# CyberDeck Linux Agent (Python, stdlib only)

Native workstation agent for Linux desktops and kiosks. **No third-party
dependencies** - it runs on any Python 3.9+ with `/proc` (every mainstream
distribution).

## What it does

| Capability | Implementation |
| --- | --- |
| Registration | One-time install token → device credentials (config file `0600`) |
| Heartbeats | Interval dictated by the server; honest `locked/unlocked/session` state + CPU/RAM/disk/load |
| Remote lock | `loginctl`, `xdg-screensaver`, GNOME/KDE screen lockers - first available |
| Remote unlock | `loginctl unlock-session` etc. **Failure is reported as failure** - no password injection, no fake success |
| Command loop | `START_SESSION`, `EXTEND_SESSION`, `LOCK`, `UNLOCK`, `TERMINATE_SESSION`, `ENTER/EXIT_MAINTENANCE` with real acks |
| Session leases | HMAC-SHA256 verified with the per-device lease key; **expiry enforced on `time.monotonic()`** so clock changes cannot extend a session |
| Reboot recovery | `/api/agent/sync` restores the live lease after restart; expired sessions re-lock |
| Offline buffering | Events queue locally and flush with the next heartbeat |

## Install

```bash
# 1. From the dashboard: Workstations → Register → copy the install token
# 2. On the workstation:
sudo mkdir -p /etc/cyberdeck
python3 agent.py register <INSTALL-TOKEN> --server https://your-platform.example \
          --config /etc/cyberdeck/agent.json

# 3. Run it (foreground test):
python3 agent.py run --config /etc/cyberdeck/agent.json

# 4. Or install as a service:
sudo cp systemd/cyberdeck-agent.service /etc/systemd/system/cyberdeck-agent@.service
sudo systemctl daemon-reload
sudo systemctl enable --now cyberdeck-agent@$(whoami)
```

## Configuration file

```json
{
  "server": "https://your-platform.example",
  "device_id": "...",
  "device_secret": "...",   // shown once at registration, never again
  "lease_key": "...",       // HMAC key for session leases
  "workstation_code": "A1B2"
}
```

Written with mode `0600`. Rotate by revoking the device in the dashboard and
re-registering with a fresh install token.

## Honest limitations (documented, not hidden)

* **Headless machines** (`no DISPLAY`): there is no screen to lock; the agent
  reports `headless` as the lock mechanism and its internal enforcement gate
  remains authoritative. Install on a machine with a desktop session for real
  screen locking.
* **Unlocking**: desktop environments that refuse programmatic unlock will
  make the agent ACK `unlock_failed` - the attendant unlocks locally. The
  agent never injects passwords.
* **Clock attacks**: lease expiry uses the monotonic clock; changing the
  system clock has no effect. The agent re-verifies the HMAC signature on
  every lease and rejects mismatches (ACK `lease_signature_invalid`).

## Development

```bash
python3 agent.py status --config /etc/cyberdeck/agent.json   # server-side view
python3 agent.py run --once --quiet                          # single cycle
```

Protocol details: `docs/agents.md`. Server API: `/api/agent/*`.
