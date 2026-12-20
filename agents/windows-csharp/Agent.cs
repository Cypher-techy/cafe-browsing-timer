using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace CyberDeck.Agent;

/// <summary>
/// The agent loop: honest heartbeats, command execution with real acks,
/// monotonic lease enforcement, offline event buffering, reboot recovery.
/// </summary>
public sealed class Agent
{
    public const string Version = "1.0.0";

    private readonly Config _cfg;
    private readonly AgentClient _client;
    private readonly List<Dictionary<string, object?>> _events = new();

    public Lease? Lease { get; private set; }
    public bool PlatformLocked { get; private set; } = true; // safe default
    public bool Running { get; private set; } = true;

    public Agent(Config cfg)
    {
        _cfg = cfg;
        _client = new AgentClient(cfg);
    }

    private static void Log(string msg)
        => Console.WriteLine($"[{DateTime.Now:HH:mm:ss}] {msg}");

    private void Emit(string type, string severity, string message, params (string Key, object? Value)[] payload)
    {
        var d = new Dictionary<string, object?>
        {
            ["event_type"] = type,
            ["severity"] = severity,
            ["message"] = message,
            ["occurred_at"] = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"),
        };
        foreach (var (k, v) in payload) d[k] = v;
        _events.Add(d);
    }

    public string LocalState()
    {
        if (Lease is { Expired: false }) return "session";
        return PlatformLocked ? "locked" : "unlocked";
    }

    // -- reboot recovery ----------------------------------------------------
    public async Task SyncAsync(CancellationToken ct)
    {
        try
        {
            var sync = await _client.SyncAsync();
            if (sync.TryGetValue("live_lease", out var raw) && raw is JsonElement el
                && el.ValueKind == JsonValueKind.Object)
            {
                var live = el.Deserialize<LiveLease>();
                if (live is not null) AdoptLease(live);
            }
        }
        catch (Exception ex)
        {
            Log($"initial sync failed ({ex.Message}) - continuing");
        }
    }

    private void AdoptLease(LiveLease live)
    {
        try
        {
            Lease = Lease.Verify(_cfg.LeaseKey, live.Payload, live.Signature);
            Log($"live session {Lease.SessionId} restored ({Lease.Remaining.TotalSeconds:F0}s monotonic)");
            if (PlatformLocked) ApplyLock(false, "recovery");
        }
        catch (Exception e)
        {
            Log($"server lease rejected: {e.Message}");
        }
    }

    // -- lock / unlock (real Win32, honest results) --------------------------
    private (bool Ok, string Mechanism) ApplyLock(bool locked)
    {
        if (!locked)
        {
            // Never unlock while a paid session is live - platform terminates first.
            var (ok, mech) = ScreenLock.Unlock();
            if (ok) PlatformLocked = false;
            return (ok, mech);
        }
        var res = ScreenLock.Lock();
        if (res.Ok) PlatformLocked = true;
        else Log($"screen lock FAILED ({res.Mechanism}) - reporting failure");
        return res;
    }

    // -- command execution --------------------------------------------------
    public async Task PollCommandsAsync(CancellationToken ct)
    {
        List<Command> commands;
        try
        {
            commands = await _client.ClaimCommandsAsync();
        }
        catch (AgentApiException e) when (e.Status == 401)
        {
            Log("credentials rejected (device revoked) - stopping");
            Running = false;
            return;
        }
        catch (Exception)
        {
            return; // offline: commands stay queued server-side
        }

        foreach (var cmd in commands)
        {
            Log($"command {cmd.CommandType} ({cmd.Id[..Math.Min(8, cmd.Id.Length)]})");
            var (ok, payload) = Execute(cmd);
            try
            {
                await _client.AckAsync(cmd.Id, ok, payload);
            }
            catch (Exception e)
            {
                Log($"ack failed: {e.Message} (command will be redelivered)");
            }
        }
    }

    private (bool Ok, object Payload) Execute(Command cmd)
    {
        try
        {
            switch (cmd.CommandType)
            {
                case "START_SESSION":
                {
                    if (!cmd.Payload.TryGetProperty("lease", out var leaseEl))
                        return (false, new { error = "missing_lease" });
                    var lease = leaseEl.Deserialize<LiveLease>()!;
                    var fresh = Lease.Verify(_cfg.LeaseKey, lease.Payload, lease.Signature);
                    var (ok, mech) = ApplyLock(false);
                    if (!ok) return (false, new { error = "screen_unlock_failed", mechanism = mech });
                    Lease = fresh;
                    Log($"session {fresh.SessionId} started, {fresh.Remaining.TotalSeconds:F0}s left (monotonic)");
                    Emit("session_started", "info", "Session started", ("session_id", fresh.SessionId));
                    return (true, new { unlocked_via = mech, expires_at = fresh.ExpiresAt });
                }
                case "EXTEND_SESSION":
                {
                    if (Lease is null) return (false, new { error = "no_active_session" });
                    if (!cmd.Payload.TryGetProperty("lease", out var leaseEl))
                        return (false, new { error = "missing_lease" });
                    var live = leaseEl.Deserialize<LiveLease>()!;
                    Lease.Extend(_cfg.LeaseKey, live.Payload, live.Signature);
                    Log($"session extended: {Lease.Remaining.TotalSeconds:F0}s left (monotonic)");
                    return (true, new { expires_at = Lease.ExpiresAt });
                }
                case "LOCK":
                {
                    var reason = cmd.Payload.TryGetProperty("reason", out var r) ? r.GetString() : "operator_request";
                    var (ok, mech) = ApplyLock(true);
                    if (!ok) return (false, new { error = "screen_lock_failed", mechanism = mech });
                    if (reason is "session_expired" or "emergency_lock_all" or "terminate")
                        Lease = null;
                    return (true, new { locked_via = mech });
                }
                case "UNLOCK":
                {
                    if (Lease is { Expired: false })
                        return (false, new { error = "live_session_exists" });
                    var (ok, mech) = ApplyLock(false);
                    return ok ? (true, (object)new { unlocked_via = mech })
                              : (false, new { error = "unlock_failed", mechanism = mech });
                }
                case "TERMINATE_SESSION":
                {
                    Lease = null;
                    var (ok, mech) = ApplyLock(true);
                    Log("session terminated -> locked");
                    return ok ? (true, (object)new { locked_via = mech })
                              : (false, new { error = "lock_failed" });
                }
                case "ENTER_MAINTENANCE":
                    Lease = null;
                    ApplyLock(true);
                    return (true, new { });
                case "EXIT_MAINTENANCE":
                    return ApplyLock(true).Ok ? (true, (object)new { }) : (false, new { error = "lock_failed" });
                default:
                    return (false, new { error = $"unknown_command:{cmd.CommandType}" });
            }
        }
        catch (Exception e)
        {
            // Signature/expiry failures: NEVER execute, always report.
            Log($"command {cmd.CommandType} rejected: {e.Message}");
            Emit("lease_rejected", "critical", e.Message, ("command_type", cmd.CommandType));
            return (false, new { error = e.Message });
        }
    }

    // -- heartbeat -----------------------------------------------------------
    public async Task<HeartbeatResult> HeartbeatAsync(CancellationToken ct)
    {
        if (Lease is { Expired: true })
        {
            Log("lease expired -> locking");
            ApplyLock(true);
            Emit("session_expired", "warning", "Lease expired - workstation locked",
                ("session_id", Lease.SessionId));
            Lease = null;
        }

        var input = new HeartbeatInput
        {
            OsVersion = Environment.OSVersion.Version.ToString(),
            Hostname = Environment.MachineName,
            Health = CollectHealth(),
            LocalState = LocalState(),
            SessionId = Lease?.SessionId,
            SessionStatus = Lease is null ? null : "active",
            RemainingSeconds = Lease is null ? null : (int)Lease.Remaining.TotalSeconds,
            QueuedEvents = _events.Take(50).ToList(),
        };
        var resp = await _client.HeartbeatAsync(input);
        _events.RemoveRange(0, Math.Min(50, _events.Count));

        if (resp.LiveLease is not null && Lease is null)
            AdoptLease(resp.LiveLease);
        return resp;
    }

    private static Dictionary<string, object?> CollectHealth()
    {
        using var proc = Process.GetCurrentProcess();
        return new Dictionary<string, object?>
        {
            ["cpu"] = new { percent = (double)proc.TotalProcessorTime.TotalMilliseconds },
            ["memory"] = new { working_set_bytes = proc.WorkingSet64 },
            ["idle_ms"] = ScreenLock.IdleMilliseconds(),
            ["os"] = RuntimeInformation.OSDescription,
            ["uptime_seconds"] = (long)(DateTime.UtcNow - Process.GetCurrentProcess().StartTime.ToUniversalTime()).TotalSeconds,
        };
    }
}
