using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace CyberDeck.Agent;

public sealed class AgentApiException(int status, string body) : Exception($"HTTP {status}: {body}")
{
    public int Status { get; } = status;
}

/// <summary>Thin JSON client for the /api/agent/* protocol.</summary>
public sealed class AgentClient
{
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(15) };
    private string _deviceId = "";
    private string _deviceSecret = "";

    public AgentClient(string server)
    {
        _http.BaseAddress = new Uri(server.TrimEnd('/'));
    }

    public AgentClient(Config cfg) : this(cfg.Server)
    {
        _deviceId = cfg.DeviceId;
        _deviceSecret = cfg.DeviceSecret;
    }

    public async Task<RegisterResult> RegisterAsync(string token, string hostname)
    {
        var payload = new
        {
            token,
            hostname,
            operating_system = "windows",
            os_version = Environment.OSVersion.Version.ToString(),
            agent_version = Agent.Version,
        };
        return await PostAsync<RegisterResult>("/api/agent/register", payload, auth: false);
    }

    public async Task<Dictionary<string, object?>> SyncAsync()
        => await GetAsync<Dictionary<string, object?>>("/api/agent/sync");

    public async Task<HeartbeatResult> HeartbeatAsync(HeartbeatInput input)
        => await PostAsync<HeartbeatResult>("/api/agent/heartbeat", input);

    public async Task<List<Command>> ClaimCommandsAsync(int limit = 10)
    {
        var data = await GetAsync<Envelope<Command>>($"/api/agent/commands?limit={limit}");
        return data.Commands ?? new List<Command>();
    }

    public async Task AckAsync(string commandId, bool ok, object? payload = null, string? error = null)
        => await PostAsync<object>("/api/agent/commands/ack",
            new { command_id = commandId, ok, error, payload });

    private async Task<T> GetAsync<T>(string path)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, path);
        Attach(req);
        using var resp = await _http.SendAsync(req);
        var body = await resp.Content.ReadAsStringAsync();
        if (!resp.IsSuccessStatusCode) throw new AgentApiException((int)resp.StatusCode, body);
        return JsonSerializer.Deserialize<T>(body, Json)!;
    }

    private async Task<T> PostAsync<T>(string path, object payload, bool auth = true)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, path)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload, Json), Encoding.UTF8, "application/json"),
        };
        if (auth) Attach(req);
        using var resp = await _http.SendAsync(req);
        var body = await resp.Content.ReadAsStringAsync();
        if (!resp.IsSuccessStatusCode) throw new AgentApiException((int)resp.StatusCode, body);
        return string.IsNullOrWhiteSpace(body) ? default! : JsonSerializer.Deserialize<T>(body, Json)!;
    }

    private void Attach(HttpRequestMessage req)
    {
        req.Headers.Add("x-device-id", _deviceId);
        req.Headers.Add("x-device-secret", _deviceSecret);
    }
}

// ---- protocol DTOs (snake_case on the wire) --------------------------------

public sealed class RegisterResult
{
    [JsonPropertyName("device_public_id")] public string DevicePublicId { get; set; } = "";
    [JsonPropertyName("device_secret")] public string DeviceSecret { get; set; } = "";
    [JsonPropertyName("lease_key")] public string LeaseKey { get; set; } = "";
    [JsonPropertyName("workstation_id")] public string WorkstationId { get; set; } = "";
    [JsonPropertyName("workstation_code")] public string WorkstationCode { get; set; } = "";
    [JsonPropertyName("tenant_id")] public string TenantId { get; set; } = "";
    [JsonPropertyName("heartbeat_interval_seconds")] public int HeartbeatIntervalSeconds { get; set; } = 20;
}

public sealed class Envelope<T>
{
    [JsonPropertyName("status")] public string Status { get; set; } = "";
    [JsonPropertyName("commands")] public List<T>? Commands { get; set; }
    [JsonPropertyName("server_time")] public string? ServerTime { get; set; }
}

public sealed class Command
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("command_type")] public string CommandType { get; set; } = "";
    [JsonPropertyName("payload")] public JsonElement Payload { get; set; }
    [JsonPropertyName("expires_at")] public string? ExpiresAt { get; set; }
}

public sealed class HeartbeatInput
{
    [JsonPropertyName("agent_version")] public string AgentVersion { get; set; } = Agent.Version;
    [JsonPropertyName("operating_system")] public string OperatingSystem { get; set; } = "windows";
    [JsonPropertyName("os_version")] public string? OsVersion { get; set; }
    [JsonPropertyName("hostname")] public string? Hostname { get; set; }
    [JsonPropertyName("health")] public Dictionary<string, object?>? Health { get; set; }
    [JsonPropertyName("local_state")] public string LocalState { get; set; } = "locked";
    [JsonPropertyName("session_id")] public string? SessionId { get; set; }
    [JsonPropertyName("session_status")] public string? SessionStatus { get; set; }
    [JsonPropertyName("remaining_seconds")] public int? RemainingSeconds { get; set; }
    [JsonPropertyName("queued_events")] public List<Dictionary<string, object?>>? QueuedEvents { get; set; }
}

public sealed class HeartbeatResult
{
    [JsonPropertyName("status")] public string Status { get; set; } = "";
    [JsonPropertyName("server_time")] public string? ServerTime { get; set; }
    [JsonPropertyName("heartbeat_interval_seconds")] public int HeartbeatIntervalSeconds { get; set; } = 20;
    [JsonPropertyName("offline_threshold_seconds")] public int OfflineThresholdSeconds { get; set; } = 75;
    [JsonPropertyName("workstation_status")] public string? WorkstationStatus { get; set; }
    [JsonPropertyName("live_lease")] public LiveLease? LiveLease { get; set; }
    [JsonPropertyName("live_session_id")] public string? LiveSessionId { get; set; }
}

public sealed class LiveLease
{
    [JsonPropertyName("payload")] public JsonElement Payload { get; set; }
    [JsonPropertyName("signature")] public string Signature { get; set; } = "";
}
