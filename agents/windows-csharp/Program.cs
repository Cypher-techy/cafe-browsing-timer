// CyberDeck native workstation agent for Windows (.NET 8, no NuGet deps).
//
// Responsibilities mirror the Linux agent exactly:
//   * one-time registration (install token -> credentials, stored DPAPI-
//     protected for the current user),
//   * honest heartbeats at the server-dictated interval,
//   * command loop with real acks (never fake success),
//   * HMAC-SHA256 session leases enforced on a MONOTONIC clock
//     (Stopwatch.GetTimestamp), so clock changes cannot extend a session,
//   * offline event buffering.
//
// Build:  dotnet build -c Release    (or: dotnet publish -r win-x64)
// Run:    cyberdeck-agent register <token> --server https://host
//         cyberdeck-agent run
using System.Text.Json;
using System.Text.Json.Serialization;

namespace CyberDeck.Agent;

public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        if (args.Length == 0)
        {
            Console.Error.WriteLine("usage: cyberdeck-agent register <token> --server URL [--config path]");
            Console.Error.WriteLine("       cyberdeck-agent run [--once] [--config path]");
            Console.Error.WriteLine("       cyberdeck-agent status [--config path]");
            return 2;
        }

        var configPath = Config.DefaultPath;
        string? server = null, token = null, name = null;
        var once = false;
        var positional = new List<string>();

        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--config" when i + 1 < args.Length:
                    configPath = args[++i];
                    break;
                case "--server" when i + 1 < args.Length:
                    server = args[++i];
                    break;
                case "--name" when i + 1 < args.Length:
                    name = args[++i];
                    break;
                case "--once":
                    once = true;
                    break;
                default:
                    positional.Add(args[i]);
                    break;
            }
        }

        try
        {
            switch (positional[0])
            {
                case "register":
                    token = positional.ElementAtOrDefault(1)
                        ?? throw new ArgumentException("missing install token");
                    if (server is null) throw new ArgumentException("--server is required");
                    await RegisterAsync(configPath, token, server, name);
                    return 0;
                case "run":
                    return await RunAsync(configPath, once);
                case "status":
                    return await StatusAsync(configPath);
                default:
                    Console.Error.WriteLine($"unknown command: {positional[0]}");
                    return 2;
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"error: {ex.Message}");
            return 1;
        }
    }

    private static async Task RegisterAsync(string configPath, string token, string server, string? name)
    {
        var client = new AgentClient(server.TrimEnd('/'));
        var result = await client.RegisterAsync(token, name ?? Environment.MachineName);
        var cfg = new Config
        {
            Server = server.TrimEnd('/'),
            DeviceId = result.DevicePublicId,
            WorkstationId = result.WorkstationId,
            WorkstationCode = result.WorkstationCode,
            TenantId = result.TenantId,
            HeartbeatIntervalSeconds = result.HeartbeatIntervalSeconds,
            RegisteredAt = DateTime.UtcNow,
        };
        cfg.SetSecrets(result.DeviceSecret, result.LeaseKey); // DPAPI-protected at rest
        Config.Save(configPath, cfg);
        Console.WriteLine($"registered workstation {cfg.WorkstationCode} -> {configPath} (DPAPI-protected)");
        Console.WriteLine("credentials stored; they are never displayed again.");
    }

    private static async Task<int> RunAsync(string configPath, bool once)
    {
        var cfg = Config.Load(configPath);
        var agent = new Agent(cfg);
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };

        Console.WriteLine($"agent {Agent.Version} running for {cfg.WorkstationCode} -> {cfg.Server}");
        await agent.SyncAsync(cts.Token);

        var interval = TimeSpan.FromSeconds(Math.Max(5, cfg.HeartbeatIntervalSeconds));
        var nextHeartbeat = DateTime.UtcNow;
        while (!cts.IsCancellationRequested)
        {
            if (DateTime.UtcNow >= nextHeartbeat)
            {
                try
                {
                    var resp = await agent.HeartbeatAsync(cts.Token);
                    interval = TimeSpan.FromSeconds(Math.Max(5, resp.HeartbeatIntervalSeconds));
                    nextHeartbeat = DateTime.UtcNow + interval;
                }
                catch (AgentApiException ex) when (ex.Status == 401)
                {
                    Console.Error.WriteLine("credentials rejected (device revoked) - stopping");
                    return 1;
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"heartbeat failed: {ex.Message} (buffering events)");
                    nextHeartbeat = DateTime.UtcNow + TimeSpan.FromSeconds(Math.Min(interval.TotalSeconds, 10));
                }
            }

            await agent.PollCommandsAsync(cts.Token);
            if (once) break;
            try { await Task.Delay(1000, cts.Token); }
            catch (TaskCanceledException) { break; }
        }

        Console.WriteLine("stopped");
        return 0;
    }

    private static async Task<int> StatusAsync(string configPath)
    {
        var cfg = Config.Load(configPath);
        var client = new AgentClient(cfg);
        var sync = await client.SyncAsync();
        Console.WriteLine(JsonSerializer.Serialize(sync, new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }
}
