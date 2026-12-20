# CyberDeck — Workstation Agents

Two native agents implement the same protocol:

| | Linux | Windows |
| --- | --- | --- |
| Path | `agents/linux-python/` | `agents/windows-csharp/` |
| Runtime | Python 3.9+ (stdlib only) | .NET 8 |
| Screen lock | `loginctl` / xdg-screensaver / GNOME / KDE | Win32 `LockWorkStation()` |
| Credential storage | config file mode `0600` | DPAPI `CurrentUser` |
| Status here | **verified live** (register → heartbeat → claim → ack) | source + build docs (no .NET SDK in this repo's sandbox) |

## 1. Registration

1. Owner: Dashboard → Workstations → **Register** → one-time install token
   (sha256 at rest, 30-minute TTL, single-use).
2. Agent:

```bash
# Linux
python3 agent.py register <TOKEN> --server https://platform.example --config /etc/cyberdeck/agent.json
# Windows
cyberdeck-agent register <TOKEN> --server https://platform.example
```

3. Server responds **once** with `device_public_id`, `device_secret`,
   `lease_key`, `workstation_code`, `heartbeat_interval_seconds`. The agent
   stores them (0600 / DPAPI) and never displays them again.

## 2. Endpoints & headers

All agent calls carry `x-device-id` + `x-device-secret` (HTTPS only in
production). Requests are rate-limited per device class.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/agent/register` | token exchange (no auth headers) |
| `POST /api/agent/heartbeat` | status + health + queued events; response: server time, intervals, **live lease** (reboot recovery), `reauth_required` on bad creds |
| `GET /api/agent/commands?limit=` | claim queued commands (marks `delivered`) |
| `POST /api/agent/commands/ack` | `{command_id, ok, error?, payload?}` — real outcome only |
| `GET /api/agent/sync` | post-reboot state + live lease |

### Heartbeat payload (honest state machine)

```json
{
  "agent_version": "1.0.0", "operating_system": "linux",
  "hostname": "kiosk-01", "health": {"cpu": {...}, "memory": {...}, "disk": {...}},
  "local_state": "locked | unlocked | session",
  "session_id": "uuid|null", "remaining_seconds": 1830,
  "queued_events": [ ...offline-buffered... ]
}
```

Platform status is **derived**, never trusted: `offline → (live session ?
occupied : local locked ? locked : available)`; missing heartbeats for
`offline_threshold_seconds` (75 s) ⇒ `offline` (unreachable — not the same as
locked).

## 3. Commands

| Type | Agent behavior | Ack payload |
| --- | --- | --- |
| `START_SESSION` | verify lease HMAC → unlock → adopt lease | `{unlocked_via, expires_at}` |
| `EXTEND_SESSION` | verify new lease (same session) → re-arm deadline | `{expires_at}` |
| `LOCK` | lock screen; reason ∈ {session_expired, emergency_lock_all, terminate} also clears lease | `{locked_via}` / failure `{error}` |
| `UNLOCK` | only when **no live lease**; otherwise `live_session_exists` failure | `{unlocked_via}` |
| `TERMINATE_SESSION` | clear lease → lock | `{locked_via}` |
| `ENTER/EXIT_MAINTENANCE` | clear lease / lock | `{}` |

Command payloads are HMAC-signed (device secret, seq, expiry) — stale or
tampered commands fail verification and are acked as failures.

## 4. Session leases (the offline enforcement contract)

* Issued server-side: HMAC-SHA256 over **canonical JSON** (sorted keys,
  compact separators) with the per-device `lease_key`.
* Carried in `START_SESSION`/`EXTEND_SESSION` and re-sent on every heartbeat.
* Agent verification: signature check on every adoption; **monotonic
  deadline** conversion at receipt (Python `time.monotonic`,
  .NET `Stopwatch.GetTimestamp`); expiry evaluated only against the monotonic
  clock → manual/NTP clock changes grant zero extra time.
* On expiry the agent locks **locally** (no connectivity needed) and emits
  `session_expired` on the next heartbeat.
* Reboot: `GET /api/agent/sync` re-delivers the live lease; an expired lease
  re-locks before anything else.

## 5. Honest capability boundaries

* **Headless Linux** (no `DISPLAY`): no screen exists to lock; agent reports
  `locked_via: headless` and its internal gate stays authoritative. Install
  on a machine with a desktop session for physical screen locking.
* **Unlock**: never automated with credentials. Desktops that refuse
  programmatic unlock get `unlock_failed` acks — attendants unlock locally.
  The product does not fake unlock success.
* **Windows build**: source compiles with the .NET 8 SDK
  (`dotnet build`); this repository's sandbox has no .NET toolchain, so the
  binary is not produced here — stated, not claimed.

## 6. Verification performed in this repository

```text
register AGENT1 (install token) → credentials stored 0600
run --once  → heartbeat recorded (last_heartbeat_at, agent_version=1.0.0)
queue LOCK  → agent claimed (delivered) → executed → acked
             workstation_commands.status=acknowledged,
             ack_payload={"locked_via":"headless"}
```

Plus the 9-step integration suite exercises the same protocol in-process
(registration, heartbeat, claim, ack side-effects, lease round-trip).

## 7. Troubleshooting

| Symptom | Meaning | Fix |
| --- | --- | --- |
| `reauth_required` / 401 | device revoked or secret rotated | re-register with a fresh install token |
| workstation `offline` | no heartbeat within threshold | check network/service; status auto-recovers |
| ack `lease_signature_invalid` | clock tampering or wrong lease key | inspect `security_events`; verify agent config not copied across machines |
| `unlock_failed` | desktop won't unlock programmatically | unlock locally; expected on hardened desktops |
