using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace CyberDeck.Agent;

/// <summary>
/// A verified session lease enforced on the MONOTONIC clock.
///
/// HMAC-SHA256 over the canonical JSON (sorted keys, compact separators) is
/// verified with the per-device lease key. Expiry is converted to a
/// Stopwatch-based monotonic deadline at receipt; from then on remaining time
/// is computed only from Stopwatch.GetTimestamp(), which cannot be moved by
/// NTP or manual clock changes - a customer changing the system clock gains
/// nothing.
/// </summary>
public sealed class Lease
{
    private static readonly long Freq = Stopwatch.Frequency;
    private long _monoDeadlineTicks; // Stopwatch ticks
    public string SessionId { get; }
    public string WorkstationId { get; }
    public string TenantId { get; }
    public DateTimeOffset IssuedAt { get; }
    public DateTimeOffset ExpiresAt { get; private set; }
    public string Signature { get; private set; }

    private Lease(JsonElement payload, string signature)
    {
        SessionId = payload.GetProperty("session_id").GetString()!;
        WorkstationId = payload.GetProperty("workstation_id").GetString()!;
        TenantId = payload.GetProperty("tenant_id").GetString()!;
        IssuedAt = DateTimeOffset.Parse(payload.GetProperty("issued_at").GetString()!);
        ExpiresAt = DateTimeOffset.Parse(payload.GetProperty("expires_at").GetString()!);
        Signature = signature;

        var remaining = ExpiresAt - DateTimeOffset.UtcNow;
        if (remaining <= TimeSpan.Zero) throw new InvalidOperationException("lease_expired");
        _monoDeadlineTicks = Stopwatch.GetTimestamp() + (long)(remaining.TotalSeconds * Freq);
    }

    public static Lease Verify(string leaseKey, JsonElement payload, string signature)
    {
        var canonical = Canonicalize(payload);
        var expected = Convert.ToHexString(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes(leaseKey), canonical)).ToLowerInvariant();
        if (!CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(expected),
                Encoding.UTF8.GetBytes(signature)))
            throw new InvalidOperationException("lease_signature_invalid");
        return new Lease(payload, signature);
    }

    public TimeSpan Remaining =>
        TimeSpan.FromSeconds(Math.Max(0,
            (_monoDeadlineTicks - Stopwatch.GetTimestamp()) / (double)Freq));

    public bool Expired => Remaining <= TimeSpan.Zero;

    /// <summary>Adopt a fresh signed lease (extension) on the same session.</summary>
    public void Extend(string leaseKey, JsonElement payload, string signature)
    {
        var fresh = Verify(leaseKey, payload, signature);
        if (fresh.SessionId != SessionId)
            throw new InvalidOperationException("lease_session_mismatch");
        ExpiresAt = fresh.ExpiresAt; // re-read via fresh instance
        _monoDeadlineTicks = Stopwatch.GetTimestamp() +
            (long)((fresh.ExpiresAt - DateTimeOffset.UtcNow).TotalSeconds * Freq);
        Signature = fresh.Signature;
    }

    /// <summary>
    /// Canonical bytes for HMAC: JSON with sorted keys and no whitespace,
    /// matching the server's signLease() in packages/security.
    /// </summary>
    internal static byte[] Canonicalize(JsonElement obj)
    {
        using var ms = new MemoryStream();
        using (var writer = new Utf8JsonWriter(ms, new JsonWriterOptions { Indented = false }))
        {
            WriteSorted(writer, obj);
        }
        return ms.ToArray();
    }

    private static void WriteSorted(Utf8JsonWriter writer, JsonElement el)
    {
        switch (el.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var prop in el.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(prop.Name);
                    WriteSorted(writer, prop.Value);
                }
                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in el.EnumerateArray()) WriteSorted(writer, item);
                writer.WriteEndArray();
                break;
            default:
                el.WriteTo(writer);
                break;
        }
    }
}
