/**
 * Durable workstation command queue.
 *
 * Commands are database rows (never fire-and-forget). Each command is signed
 * with the target device's secret so the agent can verify authenticity and
 * reject replays (monotonic seq + expiry).
 *
 * Status lifecycle: queued -> delivered -> acknowledged | failed | expired.
 * The dashboard NEVER reports success until the agent acknowledges.
 */
import crypto from 'node:crypto';
import { PoolClient } from 'pg';
import { decryptSecret, signCommand } from '@cyberdeck/security';
import { env } from './env';
import { ConflictError, NotFoundError } from './db';

export type CommandTypeName =
  | 'LOCK' | 'UNLOCK' | 'START_SESSION' | 'PAUSE_SESSION' | 'RESUME_SESSION'
  | 'EXTEND_SESSION' | 'TERMINATE_SESSION' | 'ENTER_MAINTENANCE'
  | 'EXIT_MAINTENANCE' | 'SYNC_STATE' | 'UPDATE_CONFIGURATION';

export interface QueueCommandInput {
  tenantId: string;
  workstationId: string;
  type: CommandTypeName;
  payload?: Record<string, unknown>;
  issuedBy?: string | null;
  issuedByRole?: string | null;
  ttlSeconds?: number;
}

export interface QueuedCommand {
  id: string;
  status: string;
  seq: number;
  expires_at: string;
}

/** Encryption key for device secrets/lease keys (derived from platform seed). */
export function deviceCryptoKeyB64(): string {
  return crypto.createHash('sha256').update(env.deviceCommandSeed).digest('base64');
}

async function loadDeviceSecret(client: PoolClient, workstationId: string): Promise<string> {
  // Secret columns are revoked from app_api (020) - use the definer accessor.
  const res = await client.query(
    `select app.get_device_secret($1) as s`,
    [workstationId],
  );
  if (!res.rows[0]?.s) throw new NotFoundError('device_not_registered');
  return decryptSecret(deviceCryptoKeyB64(), res.rows[0].s.toString('base64'));
}

export async function queueCommand(
  client: PoolClient,
  input: QueueCommandInput,
): Promise<QueuedCommand> {
  const secret = await loadDeviceSecret(client, input.workstationId);

  const commandId = crypto.randomUUID();
  const seqRes = await client.query('select app.next_command_seq($1) as seq', [input.workstationId]);
  const seq = Number(seqRes.rows[0].seq);
  const expiresAt = new Date(Date.now() + (input.ttlSeconds ?? 60) * 1000).toISOString();

  const signature = signCommand(secret, {
    commandId,
    workstationId: input.workstationId,
    type: input.type,
    seq,
    expiresAt,
  });

  const res = await client.query(
    `insert into workstation_commands
       (id, tenant_id, workstation_id, command_type, payload, status, seq, signature,
        issued_by, issued_by_role, expires_at)
     values ($1, $2, $3, $4, $5::jsonb, 'queued', $6, $7, $8, $9, $10)
     returning id, status, seq, expires_at`,
    [
      commandId, input.tenantId, input.workstationId, input.type,
      JSON.stringify(input.payload ?? {}), seq, signature,
      input.issuedBy ?? null, input.issuedByRole ?? null, expiresAt,
    ],
  );

  // Record an operational event so the dashboard history reflects the intent
  // (execution is reported separately via acknowledgement).
  await client.query(
    `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
     values ($1, $2, $3, 'info', $4, $5::jsonb)`,
    [
      input.tenantId, input.workstationId,
      `command_${input.type.toLowerCase()}`,
      `Command ${input.type} queued`,
      JSON.stringify({ command_id: commandId, issued_by: input.issuedBy ?? null }),
    ],
  );

  return res.rows[0] as QueuedCommand;
}

/** Queue a command only if the device is online (else report unreachable). */
export async function queueCommandIfOnline(
  client: PoolClient,
  input: QueueCommandInput,
): Promise<{ queued: QueuedCommand | null; reachable: boolean; last_heartbeat_at: string | null }> {
  const ws = await client.query(
    `select last_heartbeat_at, status,
            (last_heartbeat_at > now() - make_interval(secs => 75)) as online
       from workstations where id = $1 and tenant_id = $2`,
    [input.workstationId, input.tenantId],
  );
  if (ws.rowCount === 0) throw new NotFoundError('workstation_not_found');
  const row = ws.rows[0];
  const reachable = Boolean(row.online);
  if (!reachable) {
    // Still queue the command (it will execute when the agent reconnects if
    // not expired) but clearly report the workstation as unreachable now.
    const queued = await queueCommand(client, input);
    return { queued, reachable: false, last_heartbeat_at: row.last_heartbeat_at };
  }
  const queued = await queueCommand(client, input);
  return { queued, reachable: true, last_heartbeat_at: row.last_heartbeat_at };
}

export async function cancelCommandsForWorkstation(
  client: PoolClient,
  tenantId: string,
  workstationId: string,
  reason: string,
): Promise<number> {
  const res = await client.query(
    `update workstation_commands
        set status = 'cancelled', error_message = $3
      where tenant_id = $1 and workstation_id = $2 and status in ('queued','delivered')`,
    [tenantId, workstationId, reason],
  );
  return res.rowCount ?? 0;
}
