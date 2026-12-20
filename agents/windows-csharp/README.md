# CyberDeck Windows Agent (.NET 8, C#)

Native workstation agent for Windows kiosks and desktops. Mirrors the Linux
agent protocol exactly: registration, honest heartbeats, command loop with
real acks, HMAC session leases enforced on a **monotonic clock**, offline
event buffering, reboot recovery.

## Build

Requires the .NET 8 SDK (not available in this repository's build sandbox -
build on a Windows machine or any machine with the SDK):

```powershell
dotnet build -c Release
# single-file publish for kiosk deployment:
dotnet publish -c Release -r win-x64 --self-contained false
```

The only package dependency is Microsoft's `System.Security.Cryptography.ProtectedData`
(for DPAPI). No third-party libraries.

## Install

```powershell
# 1. Dashboard → Workstations → Register → copy the install token
cyberdeck-agent register <INSTALL-TOKEN> --server https://your-platform.example
#    credentials are DPAPI-protected for the current user at:
#    %APPDATA%\CyberDeck\agent.json

# 2. Run (foreground test)
cyberdeck-agent run

# 3. As a Windows service / scheduled task (run as the logged-in kiosk user):
schtasks /create /tn CyberDeckAgent /tr "cyberdeck-agent run" /sc onlogon
```

## Security properties

| Property | Implementation |
| --- | --- |
| Credentials at rest | DPAPI `CurrentUser` scope - readable only by the same Windows user |
| Lease authenticity | HMAC-SHA256 with the per-device lease key, canonical JSON (sorted keys) |
| Clock attacks | Expiry tracked with `Stopwatch.GetTimestamp()` (monotonic); wall-clock changes cannot extend a session |
| Fake success | Every command ack carries the real outcome; `LockWorkStation()` failure is reported as failure |
| Unlock | **Never** automated - no password storage/injection. Attendants unlock locally; the agent ACKs `unlock_failed` truthfully |
| Reboot recovery | `GET /api/agent/sync` restores the live lease; expired sessions re-lock before anything else |

## Protocol

See `docs/agents.md`. Endpoints: `/api/agent/register`, `/api/agent/heartbeat`,
`/api/agent/commands`, `/api/agent/commands/ack`, `/api/agent/sync`.
Auth headers: `x-device-id` + `x-device-secret` (HTTPS only in production).

## Files

| File | Purpose |
| --- | --- |
| `Program.cs` | CLI (`register` / `run` / `status`) |
| `Agent.cs` | Heartbeat loop, command execution, lease enforcement |
| `AgentClient.cs` | JSON HTTP client + protocol DTOs |
| `Lease.cs` | HMAC verification + monotonic deadline |
| `ScreenLock.cs` | Win32 `LockWorkStation()` + idle detection |
| `Config.cs` | DPAPI-protected credential storage |
