#!/usr/bin/env python3
"""
CyberDeck native workstation agent for Linux (stdlib only - no pip deps).

Responsibilities
  * One-time registration: exchange an install token for device credentials
    (stored chmod 600 in the config file - never logged, never sent back).
  * Heartbeats: report honest platform status (locked / unlocked / session,
    health, uptime) at the interval the server dictates.
  * Command loop: claim queued commands (START_SESSION, EXTEND_SESSION, LOCK,
    UNLOCK, TERMINATE_SESSION, ENTER/EXIT_MAINTENANCE) and ACK the *actual*
    result - a failed screen lock is reported as failed, never faked.
  * Signed session leases: HMAC-SHA256 verified with the per-device lease key.
    Expiry is enforced on a MONOTONIC clock, so changing the system clock
    cannot extend a customer's session.
  * Offline buffering: events are queued locally and flushed with the next
    heartbeat when connectivity returns.

Usage
  python3 agent.py register <install-token> --server https://host [--name ...]
  python3 agent.py run [--once]
  python3 agent.py status

Config file: /etc/cyberdeck/agent.json (or --config / CYBERDECK_AGENT_CONFIG).
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import platform
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Optional

AGENT_VERSION = "1.0.0"
DEFAULT_CONFIG = os.environ.get(
    "CYBERDECK_AGENT_CONFIG",
    str(Path.home() / ".config" / "cyberdeck" / "agent.json"),
)

# --------------------------------------------------------------------------
# Small HTTP client (stdlib urllib) - the platform talks plain JSON over HTTP(S)
# --------------------------------------------------------------------------


class ApiError(Exception):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body[:200]}")
        self.status = status
        self.body = body


class Client:
    def __init__(self, server: str, device_id: str = "", device_secret: str = ""):
        self.server = server.rstrip("/")
        self.device_id = device_id
        self.device_secret = device_secret

    def post(self, path: str, payload: dict, auth: bool = True) -> Any:
        return self._request("POST", path, payload, auth)

    def get(self, path: str, auth: bool = True) -> Any:
        return self._request("GET", path, None, auth)

    def _request(self, method: str, path: str, payload: Optional[dict], auth: bool) -> Any:
        url = f"{self.server}{path}"
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        req.add_header("User-Agent", f"cyberdeck-agent/{AGENT_VERSION}")
        if auth:
            req.add_header("x-device-id", self.device_id)
            req.add_header("x-device-secret", self.device_secret)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                body = resp.read().decode()
                return json.loads(body) if body else {}
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")
            raise ApiError(e.code, body) from None
        except (urllib.error.URLError, TimeoutError) as e:
            raise ConnectionError(str(e)) from None


# --------------------------------------------------------------------------
# Config persistence (credentials are written once, mode 0600)
# --------------------------------------------------------------------------


def load_config(path: str) -> dict:
    p = Path(path)
    if not p.exists():
        raise SystemExit(
            f"not registered: {path} missing. Run: agent.py register <token> --server URL"
        )
    return json.loads(p.read_text())


def save_config(path: str, cfg: dict) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=2))
    tmp.chmod(0o600)
    tmp.replace(p)


# --------------------------------------------------------------------------
# Screen lock / unlock - real mechanisms, honest results.
# Each strategy returns True only when the OS confirms the request was sent.
# --------------------------------------------------------------------------


def _run(cmd: list[str]) -> bool:
    try:
        return subprocess.run(
            cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10
        ).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def display_available() -> bool:
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def lock_screen() -> tuple[bool, str]:
    """Try every known lock mechanism; return (ok, mechanism)."""
    if not display_available():
        # Headless workstation: there is no screen to lock. The agent's own
        # enforcement gate is the authority; report honestly.
        return True, "headless"
    strategies = [
        (["loginctl", "lock-session"], "loginctl"),
        (["xdg-screensaver", "lock"], "xdg-screensaver"),
        (["gnome-screensaver-command", "-l"], "gnome-screensaver"),
        (["qdbus", "org.freedesktop.ScreenSaver", "/ScreenSaver", "Lock"], "kscreenlocker"),
        (["dbus-send", "--dest=org.freedesktop.ScreenSaver",
          "--type=method_call", "/ScreenSaver", "org.freedesktop.ScreenSaver.Lock"], "dbus-screensaver"),
    ]
    for cmd, name in strategies:
        if shutil.which(cmd[0]) and _run(cmd):
            return True, name
    return False, "no_mechanism"


def unlock_screen() -> tuple[bool, str]:
    if not display_available():
        return True, "headless"
    strategies = [
        (["loginctl", "unlock-session"], "loginctl"),
        (["qdbus", "org.freedesktop.ScreenSaver", "/ScreenSaver", "UnLock"], "kscreenlocker"),
    ]
    for cmd, name in strategies:
        if shutil.which(cmd[0]) and _run(cmd):
            return True, name
    # Deliberately NO password-injection tricks: if the desktop cannot be
    # unlocked programmatically the agent reports failure and the attendant
    # unlocks locally. Never fake success.
    return False, "no_mechanism"


# --------------------------------------------------------------------------
# Health collection (stdlib only)
# --------------------------------------------------------------------------


def read_mem() -> dict:
    try:
        info: dict[str, int] = {}
        with open("/proc/meminfo") as f:
            for line in f:
                key, _, rest = line.partition(":")
                info[key] = int(rest.strip().split()[0])  # kB
        total = info.get("MemTotal", 0)
        avail = info.get("MemAvailable", 0)
        used_pct = round(100 * (total - avail) / total, 1) if total else 0
        return {"percent": used_pct, "total_kb": total}
    except (OSError, ValueError, KeyError):
        return {}


def read_disk() -> dict:
    try:
        st = shutil.disk_usage("/")
        return {"percent": round(100 * st.used / st.total, 1), "total_bytes": st.total}
    except OSError:
        return {}


def read_cpu() -> dict:
    """Instantaneous CPU% from two /proc/stat samples (100 ms apart)."""

    def sample() -> list[int]:
        with open("/proc/stat") as f:
            parts = f.readline().split()[1:]
            return [int(x) for x in parts]

    try:
        a = sample()
        time.sleep(0.1)
        b = sample()
        idle = b[3] - a[3]
        total = sum(b) - sum(a)
        pct = round(100 * (1 - idle / total), 1) if total else 0.0
        return {"percent": pct}
    except (OSError, IndexError, ZeroDivisionError):
        return {}


def read_load() -> list[float]:
    try:
        return list(os.getloadavg())
    except OSError:
        return []


# --------------------------------------------------------------------------
# Lease enforcement: HMAC verify + monotonic deadline
# --------------------------------------------------------------------------


def canonical(obj: dict) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()


def verify_lease(lease_key: str, payload: dict, signature: str) -> bool:
    expected = hmac.new(lease_key.encode(), canonical(payload), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


class Lease:
    """A verified session lease enforced on the MONOTONIC clock.

    On receipt we convert the remaining wall-clock time into a monotonic
    deadline. From then on expiry is computed only from time.monotonic(),
    which cannot be moved by NTP/manual clock changes - a customer changing
    the system clock gains nothing.
    """

    def __init__(self, payload: dict, signature: str, lease_key: str):
        if not verify_lease(lease_key, payload, signature):
            raise ValueError("lease_signature_invalid")
        import datetime as _dt

        expires = _dt.datetime.fromisoformat(payload["expires_at"].replace("Z", "+00:00"))
        now = _dt.datetime.now(_dt.timezone.utc)
        remaining = (expires - now).total_seconds()
        if remaining <= 0:
            raise ValueError("lease_expired")
        self.payload = payload
        self.signature = signature
        self.remaining_initial = remaining
        self._mono_deadline = time.monotonic() + remaining

    @property
    def session_id(self) -> str:
        return self.payload["session_id"]

    @property
    def remaining(self) -> float:
        return max(0.0, self._mono_deadline - time.monotonic())

    @property
    def expired(self) -> bool:
        return self.remaining <= 0.0

    def extend(self, payload: dict, signature: str, lease_key: str) -> None:
        if not verify_lease(lease_key, payload, signature):
            raise ValueError("lease_signature_invalid")
        if payload["session_id"] != self.payload["session_id"]:
            raise ValueError("lease_session_mismatch")
        import datetime as _dt

        expires = _dt.datetime.fromisoformat(payload["expires_at"].replace("Z", "+00:00"))
        remaining = (expires - _dt.datetime.now(_dt.timezone.utc)).total_seconds()
        if remaining <= 0:
            raise ValueError("lease_expired")
        self.payload = payload
        self.signature = signature
        self._mono_deadline = time.monotonic() + remaining


# --------------------------------------------------------------------------
# The agent
# --------------------------------------------------------------------------


class Agent:
    def __init__(self, cfg: dict, config_path: str, verbose: bool = True):
        self.cfg = cfg
        self.config_path = config_path
        self.verbose = verbose
        self.client = Client(cfg["server"], cfg["device_id"], cfg["device_secret"])
        self.lease: Optional[Lease] = None
        self.platform_locked = True  # safe default: locked until told otherwise
        self.maintenance = False
        self.events: list[dict] = []
        self.running = True
        self.last_command_at: Optional[str] = None
        self._lock_mechanism = "unknown"

    # -- logging -----------------------------------------------------------
    def log(self, msg: str) -> None:
        if self.verbose:
            print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)

    def emit(self, event_type: str, severity: str, message: str, **payload: Any) -> None:
        self.events.append(
            {
                "event_type": event_type,
                "severity": severity,
                "message": message,
                "payload": payload,
                "occurred_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
        )

    # -- state -------------------------------------------------------------
    def local_state(self) -> str:
        if self.lease and not self.lease.expired:
            return "session"
        return "locked" if self.platform_locked else "unlocked"

    def apply_lock(self, locked: bool, reason: str) -> tuple[bool, str]:
        """Real screen lock/unlock; returns (ok, mechanism)."""
        ok, mech = (lock_screen() if locked else unlock_screen())
        if ok:
            self.platform_locked = locked
            self._lock_mechanism = mech
        else:
            self.log(f"screen {'lock' if locked else 'unlock'} FAILED ({mech}) - reporting failure")
        return ok, mech

    # -- commands ----------------------------------------------------------
    def execute(self, cmd: dict) -> tuple[bool, dict]:
        ctype = cmd.get("command_type", "")
        payload = cmd.get("payload") or {}
        lease_key = self.cfg["lease_key"]
        result: dict[str, Any] = {}
        try:
            if ctype == "START_SESSION":
                lease = Lease(payload.get("lease", {}).get("payload", {}),
                              payload.get("lease", {}).get("signature", ""), lease_key)
                ok, mech = self.apply_lock(False, "start_session")
                if not ok:
                    return False, {"error": "screen_unlock_failed", "mechanism": mech}
                self.lease = lease
                self.log(f"session {lease.session_id} started (unlock via {mech}), "
                         f"expires in {int(lease.remaining)}s (monotonic)")
                self.emit("session_started", "info", "Session started", session_id=lease.session_id)
                return True, {"unlocked_via": mech, "expires_at": lease.payload["expires_at"]}

            if ctype == "EXTEND_SESSION":
                if not self.lease:
                    return False, {"error": "no_active_session"}
                lp = payload.get("lease", {})
                self.lease.extend(lp.get("payload", {}), lp.get("signature", ""), lease_key)
                self.log(f"session extended: {int(self.lease.remaining)}s remaining (monotonic)")
                return True, {"expires_at": self.lease.payload["expires_at"]}

            if ctype == "LOCK":
                ok, mech = self.apply_lock(True, payload.get("reason", "operator"))
                if not ok:
                    return False, {"error": "screen_lock_failed", "mechanism": mech}
                if payload.get("reason") in ("session_expired", "emergency_lock_all", "terminate"):
                    self.lease = None
                return True, {"locked_via": mech}

            if ctype == "UNLOCK":
                if self.lease and not self.lease.expired:
                    # Never unlock while a paid session is live - the platform
                    # would have terminated it first.
                    return False, {"error": "live_session_exists"}
                ok, mech = self.apply_lock(False, "unlock")
                return (ok, {"unlocked_via": mech}) if ok else (False, {"error": "unlock_failed", "mechanism": mech})

            if ctype == "TERMINATE_SESSION":
                self.lease = None
                ok, mech = self.apply_lock(True, "terminate")
                self.log("session terminated -> locked")
                return (ok, {"locked_via": mech}) if ok else (False, {"error": "lock_failed"})

            if ctype == "ENTER_MAINTENANCE":
                self.maintenance = True
                self.lease = None
                self.apply_lock(True, "maintenance")
                return True, {}

            if ctype == "EXIT_MAINTENANCE":
                self.maintenance = False
                ok, mech = self.apply_lock(True, "maintenance_exit")
                return (ok, {}) if ok else (False, {"error": "lock_failed"})

            return False, {"error": f"unknown_command:{ctype}"}
        except ValueError as e:
            # Signature/expiry failures: NEVER execute, always report.
            self.log(f"command {ctype} rejected: {e}")
            self.emit("lease_rejected", "critical", str(e), command_type=ctype)
            return False, {"error": str(e)}

    def poll_commands(self) -> None:
        try:
            data = self.client.get("/api/agent/commands?limit=10")
        except ConnectionError:
            return
        except ApiError as e:
            if e.status == 401:
                self.log("credentials rejected (revoked?) - stopping agent")
                self.running = False
            return
        # Route responds {status, commands: [...], server_time}
        commands = data.get("commands") if isinstance(data, dict) else data
        for cmd in commands or []:
            self.log(f"command {cmd.get('command_type')} ({cmd.get('id', '')[:8]})")
            ok, res = self.execute(cmd)
            try:
                self.client.post(
                    "/api/agent/commands/ack",
                    {"command_id": cmd["id"], "ok": ok, "payload": res},
                )
                self.last_command_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            except (ConnectionError, ApiError) as e:
                self.log(f"ack failed: {e} (command will be redelivered)")

    # -- heartbeat ---------------------------------------------------------
    def heartbeat(self) -> dict:
        # Expired lease -> lock immediately (honest local enforcement).
        if self.lease and self.lease.expired:
            self.log("lease expired -> locking")
            self.apply_lock(True, "session_expired")
            self.emit("session_expired", "warning", "Lease expired - workstation locked",
                      session_id=self.lease.session_id)
            self.lease = None

        health = {
            "cpu": read_cpu(),
            "memory": read_mem(),
            "disk": read_disk(),
            "loadavg": read_load(),
            "display": display_available(),
            "lock_mechanism": self._lock_mechanism,
            "uptime_seconds": int(time.time() - psutil_boot_time()),
        }
        payload = {
            "agent_version": AGENT_VERSION,
            "operating_system": "linux",
            "os_version": platform.release(),
            "hostname": socket.gethostname(),
            "health": health,
            "local_state": self.local_state(),
            "session_id": self.lease.session_id if self.lease else None,
            "session_status": "active" if self.lease else None,
            "remaining_seconds": int(self.lease.remaining) if self.lease else None,
            "queued_events": self.events[:50],
        }
        resp = self.client.post("/api/agent/heartbeat", payload)
        self.events = self.events[50:]

        # Server may hand back the live lease (post-restart recovery).
        live = resp.get("live_lease")
        if live and not self.lease:
            try:
                self.lease = Lease(live.get("payload", {}), live.get("signature", ""),
                                   self.cfg["lease_key"])
                self.log(f"recovered live session {self.lease.session_id} from server "
                         f"({int(self.lease.remaining)}s left)")
                if self.platform_locked:
                    self.apply_lock(False, "recovery")
            except ValueError as e:
                self.log(f"server lease rejected: {e}")
        return resp


def psutil_boot_time() -> float:
    try:
        with open("/proc/stat") as f:
            for line in f:
                if line.startswith("btime"):
                    return float(line.split()[1])
    except (OSError, ValueError, IndexError):
        pass
    return time.time()


# --------------------------------------------------------------------------
# Registration + main
# --------------------------------------------------------------------------


def cmd_register(args: argparse.Namespace) -> None:
    client = Client(args.server)
    result = client.post(
        "/api/agent/register",
        {
            "token": args.token,
            "hostname": args.name or socket.gethostname(),
            "operating_system": "linux",
            "os_version": platform.release(),
            "agent_version": AGENT_VERSION,
        },
        auth=False,
    )
    cfg = {
        "server": args.server.rstrip("/"),
        "device_id": result["device_public_id"],
        "device_secret": result["device_secret"],
        "lease_key": result["lease_key"],
        "workstation_id": result["workstation_id"],
        "workstation_code": result["workstation_code"],
        "tenant_id": result["tenant_id"],
        "heartbeat_interval_seconds": result.get("heartbeat_interval_seconds", 20),
        "registered_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    save_config(args.config, cfg)
    print(f"registered workstation {cfg['workstation_code']} -> {args.config} (mode 0600)")
    print("credentials stored; they are never displayed again.")


def cmd_status(args: argparse.Namespace) -> None:
    cfg = load_config(args.config)
    client = Client(cfg["server"], cfg["device_id"], cfg["device_secret"])
    try:
        sync = client.get("/api/agent/sync")
    except (ConnectionError, ApiError) as e:
        print(f"server unreachable: {e}")
        return
    print(json.dumps(sync, indent=2))


def cmd_run(args: argparse.Namespace) -> None:
    cfg = load_config(args.config)
    agent = Agent(cfg, args.config, verbose=not args.quiet)

    def stop(*_: Any) -> None:
        agent.log("signal received - shutting down")
        agent.running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    interval = max(5, int(cfg.get("heartbeat_interval_seconds", 20)))
    agent.log(f"agent {AGENT_VERSION} running for {cfg['workstation_code']} "
              f"-> {cfg['server']} (heartbeat {interval}s)")

    # Initial sync: recover any live session after reboot.
    try:
        sync = client_sync(agent)
        live = (sync or {}).get("live_lease")
        if live:
            try:
                agent.lease = Lease(live.get("payload", {}), live.get("signature", ""),
                                    cfg["lease_key"])
                agent.log(f"live session {agent.lease.session_id} restored after restart")
            except ValueError as e:
                agent.log(f"sync lease rejected: {e}")
    except (ConnectionError, ApiError) as e:
        agent.log(f"initial sync failed ({e}) - continuing offline")

    next_hb = 0.0
    while agent.running:
        now = time.monotonic()
        if now >= next_hb:
            try:
                resp = agent.heartbeat()
                nxt = int(resp.get("heartbeat_interval_seconds", interval))
                interval = max(5, nxt)
                next_hb = time.monotonic() + interval
            except ConnectionError as e:
                agent.log(f"heartbeat failed: {e} (buffering events)")
                next_hb = time.monotonic() + min(interval, 10)
            except ApiError as e:
                if e.status == 401:
                    agent.log("credentials rejected (device revoked) - stopping")
                    break
                agent.log(f"heartbeat error: {e}")
                next_hb = time.monotonic() + min(interval, 10)
        agent.poll_commands()
        if args.once:
            break
        time.sleep(1)

    agent.log("stopped")


def client_sync(agent: Agent) -> dict:
    return agent.client.get("/api/agent/sync")


def main() -> None:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--config", default=DEFAULT_CONFIG, help="config file path")

    parser = argparse.ArgumentParser(description="CyberDeck Linux workstation agent",
                                    parents=[common])
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_reg = sub.add_parser("register", help="exchange install token for credentials",
                           parents=[common])
    p_reg.add_argument("token")
    p_reg.add_argument("--server", required=True, help="platform base URL")
    p_reg.add_argument("--name", default=None, help="hostname label")

    p_run = sub.add_parser("run", help="run the agent loop", parents=[common])
    p_run.add_argument("--once", action="store_true", help="single heartbeat+poll then exit")
    p_run.add_argument("--quiet", action="store_true")

    sub.add_parser("status", help="print server-side sync state", parents=[common])

    args = parser.parse_args()
    if args.cmd == "register":
        cmd_register(args)
    elif args.cmd == "run":
        cmd_run(args)
    elif args.cmd == "status":
        cmd_status(args)


if __name__ == "__main__":
    main()
