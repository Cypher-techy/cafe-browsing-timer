/**
 * Workstation agent protocol service.
 *
 * Device auth flow:
 *   1. Agent presents { device_public_id, device_secret } headers.
 *   2. Server verifies via app.authenticate_device (hash compare, definer).
 *   3. All subsequent queries run with role='device' bound to that
 *      workstation - Row Level Security confines the agent to its own rows.
 *
 * Commands are fetched (queued->delivered), executed, then acknowledged
 * (delivered->acknowledged). Ack side-effects update platform state ONLY
 * after the agent confirms execution.
 */
import crypto from 'node:crypto';
import {
  withContext, UnauthorizedError, NotFoundError, ConflictError, ForbiddenError,
} from '@lib/db';
import { decryptSecret, encryptSecret, signLease } from '@cyberdeck/security';
import { deviceCryptoKeyB64 } from '@lib/commands';
import { getStoredLease } from '@lib/lease';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import { newDevicePublicId } from '@lib/refs';
import { env } from '@lib/env';

export interface DeviceAuth {
  device_id: string;
  tenant_id: string;
  workstation_id: string;
}

export async function authenticateDevice(publicId: string, secret: string): Promise<DeviceAuth | null> {
  if (!publicId || !secret) return null;
  const rows = await withContext({ role: 'service' }, (c) =>
    c.query('select * from app.authenticate_device($1, $2)', [publicId, secret]),
  );
  const row = rows.rows[0] as
    | { device_id: string; tenant_id: string; workstation_id: string; status: string }
    | undefined;
  if (!row) return null;
  return { device_id: row.device_id, tenant_id: row.tenant_id, workstation_id: row.workstation_id };
}

// --- Registration ------------------------------------------------------------

export interface RegisterDeviceInput {
  token: string;
  hostname: string;
  operating_system: 'windows' | 'linux' | 'macos' | 'other';
  os_version?: string;
  agent_version: string;
  ip?: string;
}

export interface RegisterDeviceResult {
  device_public_id: string;
  device_secret: string;
  lease_key: string;
  workstation_id: string;
  workstation_code: string;
  tenant_id: string;
  heartbeat_interval_seconds: number;
}

export async function registerDevice(input: RegisterDeviceInput): Promise<RegisterDeviceResult> {
  const devicePublicId = newDevicePublicId();
  const deviceSecret = crypto.randomBytes(32).toString('hex');
  const leaseKey = crypto.randomBytes(32).toString('hex');
  const key = deviceCryptoKeyB64();

  const row = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query(
      `select * from app.register_device($1, $2, $3, $4::bytea, $5, $6::bytea, $7, $8, $9, $10, $11)`,
      [
        input.token, devicePublicId,
        crypto.createHash('sha256').update(deviceSecret).digest('hex'),
        Buffer.from(encryptSecret(key, deviceSecret), 'base64'),
        crypto.createHash('sha256').update(leaseKey).digest('hex'),
        Buffer.from(encryptSecret(key, leaseKey), 'base64'),
        input.hostname, input.operating_system, input.os_version ?? null,
        input.agent_version, input.ip ?? null,
      ],
    );
    return res.rows[0] as
      | { tenant_id: string; workstation_id: string; workstation_code: string; heartbeat_interval: number }
      | undefined;
  }).catch((err: Error) => {
    if (err.message === 'invalid_or_expired_token') throw new UnauthorizedError('invalid_or_expired_token');
    throw err;
  });

  if (!row) throw new UnauthorizedError('invalid_or_expired_token');

  await audit({
    tenantId: row.tenant_id, action: 'device.register', entityType: 'workstation',
    entityId: row.workstation_id, actorType: 'device',
    actorLabel: input.hostname, metadata: { agent_version: input.agent_version, os: input.operating_system },
  });

  return {
    device_public_id: devicePublicId,
    device_secret: deviceSecret,
    lease_key: leaseKey,
    workstation_id: row.workstation_id,
    workstation_code: row.workstation_code,
    tenant_id: row.tenant_id,
    heartbeat_interval_seconds: row.heartbeat_interval ?? 20,
  };
}

// --- Heartbeat ---------------------------------------------------------------

export interface HeartbeatInput {
  agent_version: string;
  operating_system: string;
  os_version?: string;
  hostname?: string;
  health?: Record<string, unknown>;
  local_state: 'locked' | 'unlocked' | 'session';
  session_id?: string | null;
  session_status?: string | null;
  remaining_seconds?: number | null;
  remote_address?: string;
}

export interface HeartbeatResult {
  status: string;
  server_time: string;
  heartbeat_interval_seconds: number;
  offline_threshold_seconds: number;
  workstation_status: string;
  live_lease: { payload: unknown; signature: string } | null;
  live_session_id: string | null;
}

export async function processHeartbeat(auth: DeviceAuth, input: HeartbeatInput): Promise<HeartbeatResult> {
  const ctx = { userId: null, tenantId: auth.tenant_id, role: 'device' as const, workstationId: auth.workstation_id };

  const result = await withContext(ctx, async (c) => {
    const hb = await c.query(
      `select app.apply_heartbeat($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10) as result`,
      [
        input.agent_version, input.operating_system, input.os_version ?? null,
        input.hostname ?? null, JSON.stringify(input.health ?? {}),
        input.local_state, input.session_id ?? null, input.session_status ?? null,
        input.remaining_seconds ?? null, input.remote_address ?? null,
      ],
    );
    const info = hb.rows[0].result as {
      status: string; previous_status: string;
      heartbeat_interval_seconds: number; offline_threshold_seconds: number;
      live_session_id: string | null; live_session_status: string | null;
      live_lease_expires_at: string | null; live_lease_signature: string | null;
      live_session_started_at: string | null;
    };

    // Re-deliver the signed lease for the live session (agent restart /
    // connectivity loss recovery).
    let liveLease: { payload: unknown; signature: string } | null = null;
    if (info.live_session_id && info.live_lease_signature && info.live_lease_expires_at) {
      const s = await c.query(
        `select id, tenant_id, workstation_id, lease_issued_at, lease_expires_at, lease_signature
           from browsing_sessions where id = $1`,
        [info.live_session_id],
      );
      if (s.rowCount) {
        liveLease = await getStoredLease(c, s.rows[0] as any);
      }
    }

    return {
      status: 'ok',
      server_time: new Date().toISOString(),
      heartbeat_interval_seconds: info.heartbeat_interval_seconds,
      offline_threshold_seconds: info.offline_threshold_seconds,
      workstation_status: info.status,
      live_lease: liveLease,
      live_session_id: info.live_session_id,
      previous_status: info.previous_status,
    };
  });

  if (result.previous_status === 'offline') {
    publishTenant(auth.tenant_id, 'workstation_updated', { workstation_id: auth.workstation_id });
  }

  return result;
}

// --- Command claim / acknowledge ---------------------------------------------

export async function claimCommands(auth: DeviceAuth, limit = 20) {
  const ctx = { userId: null, tenantId: auth.tenant_id, role: 'device' as const, workstationId: auth.workstation_id };
  return withContext(ctx, async (c) => {
    const res = await c.query('select * from app.claim_pending_commands($1)', [limit]);
    if (res.rowCount) {
      publishTenant(auth.tenant_id, 'command_updated', {
        workstation_id: auth.workstation_id, count: res.rowCount,
      });
    }
    return res.rows;
  });
}

export interface AckInput {
  command_id: string;
  ok: boolean;
  error?: string;
  payload?: Record<string, unknown>;
}

export async function acknowledgeCommand(auth: DeviceAuth, input: AckInput) {
  const ctx = { userId: null, tenantId: auth.tenant_id, role: 'device' as const, workstationId: auth.workstation_id };

  const outcome = await withContext(ctx, async (c) => {
    // Load the command first (device-scoped read) for type + payload.
    const cmd = await c.query(
      `select id, command_type, payload, status from workstation_commands
        where id = $1 and workstation_id = $2 and tenant_id = $3`,
      [input.command_id, auth.workstation_id, auth.tenant_id],
    );
    if (!cmd.rowCount) throw new NotFoundError('command_not_found');
    const command = cmd.rows[0];

    const ack = await c.query(
      `select * from app.ack_command($1, $2, $3, $4::jsonb)`,
      [input.command_id, input.ok, input.error ?? null, JSON.stringify(input.payload ?? {})],
    );

    // --- Ack side-effects: platform state changes only after confirmation ---
    if (input.ok) {
      await applyAckSideEffects(c, auth, command.command_type, command.payload ?? {});
    }

    return { command: command.command_type, ack: ack.rows[0], previous_status: command.status };
  });

  await audit({
    tenantId: auth.tenant_id, action: 'command.ack', entityType: 'command',
    entityId: input.command_id, actorType: 'device',
    metadata: { command_type: outcome.command, ok: input.ok, error: input.error ?? null },
    outcome: input.ok ? 'success' : 'failure',
  });
  publishTenant(auth.tenant_id, 'command_updated', {
    workstation_id: auth.workstation_id, command_id: input.command_id, status: outcome.ack?.status,
  });
  publishTenant(auth.tenant_id, 'workstation_updated', { workstation_id: auth.workstation_id });
  return outcome.ack;
}

async function applyAckSideEffects(
  c: any,
  auth: DeviceAuth,
  commandType: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const { tenantId, workstationId } = { tenantId: auth.tenant_id, workstationId: auth.workstation_id };

  switch (commandType) {
    case 'START_SESSION': {
      const sessionId = payload.session_id as string | undefined;
      if (!sessionId) break;
      const s = await c.query(
        `update browsing_sessions
            set status = 'active', started_at = coalesce(started_at, now())
          where id = $1 and tenant_id = $2 and workstation_id = $3
            and status in ('authorized','active')
          returning id`,
        [sessionId, tenantId, workstationId],
      );
      if (s.rowCount) {
        await c.query(
          `update workstations set status = 'occupied', current_session_id = $3
            where id = $1 and tenant_id = $2`,
          [workstationId, tenantId, sessionId],
        );
        await c.query(
          `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
           values ($1, $2, 'session_started', 'info', 'Session started (agent acknowledged)', $3::jsonb)`,
          [tenantId, workstationId, JSON.stringify({ session_id: sessionId })],
        );
        await c.query(
          `select app.notify($1, 'session_started', 'Session started',
                             'A browsing session is now active.', 'info',
                             'session', $2::text, $3::jsonb, '{owner,attendant}')`,
          [tenantId, sessionId, JSON.stringify({ workstation_id: workstationId })],
        );
      }
      break;
    }
    case 'LOCK': {
      const reason = (payload.reason as string) ?? 'operator_request';
      if (reason === 'session_expired' || reason === 'emergency_lock_all' || reason === 'terminate') {
        await c.query(
          `update workstations set status = 'locked', current_session_id = null
            where id = $1 and tenant_id = $2`,
          [workstationId, tenantId],
        );
      } else {
        await c.query(
          `update workstations set status = 'locked' where id = $1 and tenant_id = $2`,
          [workstationId, tenantId],
        );
      }
      await c.query(
        `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
         values ($1, $2, 'workstation_locked', 'info', 'Workstation locked (confirmed by agent)', $3::jsonb)`,
        [tenantId, workstationId, JSON.stringify({ reason })],
      );
      break;
    }
    case 'UNLOCK': {
      await c.query(
        `update workstations set status = 'available'
          where id = $1 and tenant_id = $2 and current_session_id is null`,
        [workstationId, tenantId],
      );
      await c.query(
        `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message)
         values ($1, $2, 'workstation_unlocked', 'info', 'Workstation unlocked (confirmed by agent)')`,
        [tenantId, workstationId],
      );
      break;
    }
    case 'TERMINATE_SESSION': {
      await c.query(
        `update workstations set status = 'locked', current_session_id = null
          where id = $1 and tenant_id = $2`,
        [workstationId, tenantId],
      );
      break;
    }
    case 'ENTER_MAINTENANCE': {
      await c.query(
        `update workstations set status = 'maintenance' where id = $1 and tenant_id = $2`,
        [workstationId, tenantId],
      );
      break;
    }
    case 'EXIT_MAINTENANCE': {
      await c.query(
        `update workstations set status = 'locked' where id = $1 and tenant_id = $2`,
        [workstationId, tenantId],
      );
      break;
    }
    default:
      break;
  }
}

/** Agent reports queued events (offline buffering) during heartbeat. */
export async function recordAgentEvents(
  auth: DeviceAuth,
  events: Array<{ event_type: string; severity?: string; message: string; payload?: Record<string, unknown> }>,
): Promise<void> {
  if (!Array.isArray(events) || events.length === 0) return;
  const ctx = { userId: null, tenantId: auth.tenant_id, role: 'device' as const, workstationId: auth.workstation_id };
  await withContext(ctx, async (c) => {
    for (const e of events.slice(0, 50)) {
      await c.query(
        `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
         values ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          auth.tenant_id, auth.workstation_id,
          String(e.event_type).slice(0, 64),
          ['info', 'warning', 'critical'].includes(e.severity ?? '') ? e.severity : 'info',
          String(e.message).slice(0, 500),
          JSON.stringify(e.payload ?? {}),
        ],
      );
    }
  });
  publishTenant(auth.tenant_id, 'workstation_updated', { workstation_id: auth.workstation_id });
}

export async function deviceSyncState(auth: DeviceAuth) {
  const ctx = { userId: null, tenantId: auth.tenant_id, role: 'device' as const, workstationId: auth.workstation_id };
  return withContext(ctx, async (c) => {
    const ws = await c.query(
      `select id, status, code from workstations where id = $1 and tenant_id = $2`,
      [auth.workstation_id, auth.tenant_id],
    );
    const session = await c.query(
      `select id, status, expires_at, started_at, approved_duration_minutes,
              lease_issued_at, lease_expires_at, lease_signature
         from browsing_sessions
        where workstation_id = $1 and status in ('authorized','active','paused')`,
      [auth.workstation_id],
    );
    let lease = null;
    if (session.rowCount) {
      lease = await getStoredLease(c, session.rows[0]);
    }
    return {
      workstation: ws.rows[0] ?? null,
      session: session.rows[0] ?? null,
      lease,
      server_time: new Date().toISOString(),
    };
  });
}
