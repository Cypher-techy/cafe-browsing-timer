using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace CyberDeck.Agent;

/// <summary>
/// Agent configuration. The device secret and lease key are encrypted with
/// DPAPI (current user scope) before touching disk - the plaintext secrets
/// never exist in the file, and never appear in logs.
/// </summary>
public sealed class Config
{
    public string Server { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string DeviceSecretEncrypted { get; set; } = "";
    public string LeaseKeyEncrypted { get; set; } = "";
    public string WorkstationId { get; set; } = "";
    public string WorkstationCode { get; set; } = "";
    public string TenantId { get; set; } = "";
    public int HeartbeatIntervalSeconds { get; set; } = 20;
    public DateTime RegisteredAt { get; set; }

    [JsonIgnore]
    public string DeviceSecret => Unprotect(DeviceSecretEncrypted);

    [JsonIgnore]
    public string LeaseKey => Unprotect(LeaseKeyEncrypted);

    public static string DefaultPath =>
        Environment.GetEnvironmentVariable("CYBERDECK_AGENT_CONFIG")
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                        "CyberDeck", "agent.json");

    public static Config Load(string path)
    {
        if (!File.Exists(path))
            throw new InvalidOperationException(
                $"not registered: {path} missing. Run: cyberdeck-agent register <token> --server URL");
        return JsonSerializer.Deserialize<Config>(File.ReadAllText(path))
               ?? throw new InvalidOperationException("invalid config file");
    }

    public static void Save(string path, Config cfg)
    {
        // secrets are protected at assignment time by the register flow
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(cfg, new JsonSerializerOptions { WriteIndented = true }));
        File.Move(tmp, path, overwrite: true);
    }

    public static string Protect(string plaintext) =>
        Convert.ToBase64String(ProtectedData.Protect(
            Encoding.UTF8.GetBytes(plaintext), null, DataProtectionScope.CurrentUser));

    private static string Unprotect(string blob)
    {
        if (string.IsNullOrEmpty(blob)) return "";
        try
        {
            return Encoding.UTF8.GetString(
                ProtectedData.Unprotect(Convert.FromBase64String(blob), null,
                                        DataProtectionScope.CurrentUser));
        }
        catch (CryptographicException)
        {
            throw new InvalidOperationException(
                "cannot decrypt credentials - config was created by a different Windows user");
        }
    }

    // Convenience setters used by registration (protect on write)
    public void SetSecrets(string deviceSecret, string leaseKey)
    {
        DeviceSecretEncrypted = Protect(deviceSecret);
        LeaseKeyEncrypted = Protect(leaseKey);
    }
}
