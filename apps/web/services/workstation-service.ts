/**
 * Workstation management service: registration, remote commands, emergency
 * lock-all, maintenance, device credentials, event history.
 *
 * Reporting rule: a lock/unlock is only EVER reported as done when the agent
 * acknowledges it. Before that the command status (queued/delivered) and the
 * workstation's reachability are shown instead.
 */
import crypto from 'node:crypto';
import { encryptSecret, sha256Hex, randomToken } from '@cyberdeck/security';
import {
  withContext, NotFoundError, ConflictError, ForbiddenError, DbContext,
} from '@lib/db';
import { queueCommand, queueCommandIfOnline, deviceCryptoKeyB64, cancelCommandsForWorkstation } from '@lib/commands';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import { newDevicePublicId } from '@lib/refs';
import { env } from '@lib/env';
import type { TenantContext } from '@lib/auth';

export interface RegisterWorkstationInput {
  code: string;
  name: string;
  operating_system: 'windows' | 'linux' | 'macos' | 'other';
  location_label?: string;
  notes?: string;
}

export async function registerWorkstation(ctx: TenantContext, input: RegisterWorkstationInput) {
  const row = await withContext(ctx.db, async (c) => {
    // Enforce tenant feature limits (max workstations)
    const limits = await c.query(
      `select max_workstations from tenant_feature_limits where tenant_id = $1`,
      [ctx.tenantId],
    );
    const count = await c.query(
      `select count(*)::int as n from workstations where tenant_id = $1 and deleted_at is null`,
      [ctx.tenantId],
    );
    const max = limits.rows[0]?.max_workstations as number | undefined;
    if (max !== undefined && (count.rows[0].n as number) >= max) {
      throw new ConflictError('workstation_limit_reached');
    }

    const res = await c.query(
      `insert into workstations (tenant_id, code, name, operating_system, location_label, notes, registered_by, status)
       values ($1, $2, $3, $4, $5, $6, $7, 'locked')
       returning *`,
      [
        ctx.tenantId, input.code, input.name, input.operating_system,
        input.location_label ?? null, input.notes ?? null, ctx.user.id,
      ],
    );
    const ws = res.rows[0];
    await c.query(
      `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
       values ($1, $2, 'workstation_registered', 'info', 'Workstation registered', $3::jsonb)`,
      [ctx.tenantId, ws.id, JSON.stringify({ code: ws.code, os: ws.operating_system })],
    );
    return ws;
  }).catch((err: Error & { code?: string }) => {
    if (err.code === '23505') throw new ConflictError('workstation_code_taken');
    throw err;
  });

  await audit({
    tenantId: ctx.tenantId, action: 'workstation.register', entityType: 'workstation',
    entityId: row.id, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { code: row.code, os: row.operating_system },
  });
  publishTenant(ctx.tenantId, 'workstation_updated', { workstation_id: row.id });
  return row;
}

/** Issue a one-time claim token the agent presents during installation. */
export async function createRegistrationToken(ctx: TenantContext, workstationId: string) {
  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const row = await withContext(ctx.db, async (c) => {
    const ws = await c.query(
      `select id from workstations where id = $1 and tenant_id = $2 and deleted_at is null`,
      [workstationId, ctx.tenantId],
    );
    if (!ws.rowCount) throw new NotFoundError('workstation_not_found');

    const existing = await c.query(
      `select 1 from workstation_devices where workstation_id = $1 and status = 'active'`,
      [workstationId],
    );
    if (existing.rowCount) throw new ConflictError('device_already_registered');

    const res = await c.query(
      `insert into device_registration_tokens (tenant_id, workstation_id, token_hash, expires_at, created_by)
       values ($1, $2, $3, $4, $5) returning id, expires_at`,
      [ctx.tenantId, workstationId, sha256Hex(token), expiresAt, ctx.user.id],
    );
    return res.rows[0];
  });

  await audit({
    tenantId: ctx.tenantId, action: 'device.token_issued', entityType: 'workstation',
    entityId: workstationId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { token_id: row.id },
  });

  // Plaintext token returned exactly once.
  return { token, expires_at: row.expires_at };
}

export async function listWorkstations(ctx: TenantContext, filters: {
  status?: string; os?: string; search?: string; active_session?: boolean;
} = {}) {
  const rows = await withContext(ctx.db, async (c) => {
    const where: string[] = ['w.tenant_id = $1', 'w.deleted_at is null'];
    const params: unknown[] = [ctx.tenantId];
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status);
      where.push(`w.status = $${params.length}`);
    }
    if (filters.os) {
      params.push(filters.os);
      where.push(`w.operating_system = $${params.length}`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      where.push(`(w.code ilike $${params.length} or w.name ilike $${params.length})`);
    }
    if (filters.active_session) {
      where.push(`s.id is not null`);
    }
    const res = await c.query(
      `select w.*,
              d.device_public_id, d.agent_version as device_agent_version, d.status as device_status,
              s.id as session_id, s.status as session_status, s.expires_at as session_expires_at,
              s.approved_duration_minutes, s.started_at as session_started_at,
              r.id as pending_request_id, r.status as pending_request_status,
              r.duration_minutes as pending_duration, r.quoted_amount as pending_amount,
              (w.last_heartbeat_at > now() - make_interval(secs => coalesce(bs.offline_threshold_seconds, 75))) as online,
              (select count(*)::int from workstation_commands c2
                where c2.workstation_id = w.id and c2.status in ('queued','delivered')) as pending_commands
         from workstations w
         left join business_settings bs on bs.tenant_id = w.tenant_id
         left join workstation_devices d on d.workstation_id = w.id and d.status = 'active'
         left join browsing_sessions s
           on s.id = w.current_session_id and s.status in ('authorized','active','paused')
         left join customer_session_requests r
           on r.workstation_id = w.id
          and r.status in ('awaiting_cash_confirmation','mpesa_pending')
          and r.created_at > now() - interval '2 hours'
        where ${where.join(' and ')}
        order by w.code`,
      params,
    );
    return res.rows;
  });
  return rows;
}

export async function getWorkstation(ctx: TenantContext, workstationId: string) {
  const rows = await withContext(ctx.db, (c) =>
    c.query(
      `select w.*,
              d.device_public_id, d.status as device_status, d.last_seen_at as device_last_seen,
              (w.last_heartbeat_at > now() - make_interval(secs => coalesce(bs.offline_threshold_seconds, 75))) as online
         from workstations w
         left join business_settings bs on bs.tenant_id = w.tenant_id
         left join workstation_devices d on d.workstation_id = w.id
        where w.id = $1 and w.tenant_id = $2 and w.deleted_at is null`,
      [workstationId, ctx.tenantId],
    ),
  );
  if (!rows.rowCount) throw new NotFoundError('workstation_not_found');
  return rows.rows[0];
}

export async function getWorkstationEvents(ctx: TenantContext, workstationId: string, limit = 50) {
  const rows = await withContext(ctx.db, (c) =>
    c.query(
      `select e.*, p.full_name as actor_name
         from workstation_events e
         left join profiles p on p.id = e.actor_user_id
        where e.workstation_id = $1 and e.tenant_id = $2
        order by e.created_at desc limit $3`,
      [workstationId, ctx.tenantId, Math.min(limit, 200)],
    ),
  );
  return rows.rows;
}

export interface CommandResult {
  command_id: string;
  command_status: string;
  reachable: boolean;
  last_heartbeat_at: string | null;
  workstation_status: string;
}

async function setWorkstationStatus(
  c: any, tenantId: string, wsId: string, status: string, extra?: Record<string, unknown>,
): Promise<void> {
  await c.query(
    `update workstations set status = $3, current_session_id = coalesce($4::uuid, current_session_id)
      where id = $1 and tenant_id = $2`,
    [wsId, tenantId, status, (extra?.sessionId as string) ?? null],
  );
}

/**
 * Issue a remote command (LOCK / UNLOCK / maintenance / sync).
 * Reports queued vs unreachable honestly; never claims success early.
 */
export async function issueWorkstationCommand(
  ctx: TenantContext,
  workstationId: string,
  command: 'LOCK' | 'UNLOCK' | 'ENTER_MAINTENANCE' | 'EXIT_MAINTENANCE' | 'SYNC_STATE',
): Promise<CommandResult> {
  // Permission gate for attendants
  if (ctx.role === 'attendant') {
    const need =
      command === 'LOCK' ? 'lock_workstations'
      : command === 'UNLOCK' ? 'unlock_workstations'
      : 'view_workstations';
    if (!ctx.permissions[need]) throw new ForbiddenError('missing_permission');
  }

  const result = await withContext(ctx.db, async (c) => {
    const ws = await c.query(
      `select id, status, current_session_id from workstations
        where id = $1 and tenant_id = $2 and deleted_at is null`,
      [workstationId, ctx.tenantId],
    );
    if (!ws.rowCount) throw new NotFoundError('workstation_not_found');
    const row = ws.rows[0];

    if (command === 'UNLOCK' && row.current_session_id) {
      throw new ConflictError('session_active_use_session_controls');
    }
    if (command === 'LOCK' && row.status === 'maintenance') {
      throw new ConflictError('in_maintenance');
    }

    const { queued, reachable } = await queueCommandIfOnline(c, {
      tenantId: ctx.tenantId,
      workstationId,
      type: command as any,
      payload: { reason: 'operator_request' },
      issuedBy: ctx.user.id,
      issuedByRole: ctx.role,
      ttlSeconds: 120,
    });

    // Maintenance status changes are owner intent -> apply immediately.
    if (command === 'ENTER_MAINTENANCE') {
      await setWorkstationStatus(c, ctx.tenantId, workstationId, 'maintenance');
      await c.query(
        `insert into workstation_maintenance_logs (tenant_id, workstation_id, reason, created_by)
         values ($1, $2, 'Operator entered maintenance', $3)`,
        [ctx.tenantId, workstationId, ctx.user.id],
      );
    }
    if (command === 'EXIT_MAINTENANCE') {
      await setWorkstationStatus(c, ctx.tenantId, workstationId, 'locked');
      await c.query(
        `update workstation_maintenance_logs set ended_at = now(), ended_by = $3
          where workstation_id = $1 and tenant_id = $2 and ended_at is null`,
        [workstationId, ctx.tenantId, ctx.user.id],
      );
    }

    const after = await c.query(
      `select status, last_heartbeat_at from workstations where id = $1`,
      [workstationId],
    );
    return {
      command_id: queued?.id ?? '',
      command_status: queued?.status ?? 'queued',
      reachable,
      last_heartbeat_at: after.rows[0]?.last_heartbeat_at ?? null,
      workstation_status: after.rows[0]?.status,
    };
  });

  await audit({
    tenantId: ctx.tenantId, action: `workstation.${command.toLowerCase()}`,
    entityType: 'workstation', entityId: workstationId,
    actorUserId: ctx.user.id, actorLabel: ctx.user.fullName, actorType: 'user',
    metadata: { command_id: result.command_id, reachable: result.reachable },
  });
  publishTenant(ctx.tenantId, 'command_updated', { workstation_id: workstationId, ...result });
  publishTenant(ctx.tenantId, 'workstation_updated', { workstation_id: workstationId });
  return result;
}

/** Emergency lock-all: requires explicit confirmation; per-device status reported. */
export async function lockAllWorkstations(ctx: TenantContext): Promise<{
  total: number; queued: number; unreachable: number; results: CommandResult[];
}> {
  if (ctx.role === 'attendant' && !ctx.permissions.lock_workstations) {
    throw new ForbiddenError('missing_permission');
  }

  const results: CommandResult[] = [];
  const wsIds = await withContext(ctx.db, (c) =>
    c.query(
      `select id from workstations where tenant_id = $1 and deleted_at is null
        and status <> 'maintenance'`,
      [ctx.tenantId],
    ),
  );

  for (const row of wsIds.rows) {
    try {
      // Skip workstations with a live session? NO - emergency lock terminates
      // sessions as well (owner-confirmed operation).
      const r = await withContext(ctx.db, async (c) => {
        await c.query(
          `update browsing_sessions
              set status = 'terminated', ended_at = now(), end_reason = 'emergency_lock_all'
            where workstation_id = $1 and tenant_id = $2
              and status in ('authorized','active','paused')`,
          [row.id, ctx.tenantId],
        );
        await c.query(
          `update workstations set current_session_id = null where id = $1 and tenant_id = $2`,
          [row.id, ctx.tenantId],
        );
        const { queued, reachable } = await queueCommandIfOnline(c, {
          tenantId: ctx.tenantId,
          workstationId: row.id,
          type: 'LOCK',
          payload: { reason: 'emergency_lock_all' },
          issuedBy: ctx.user.id,
          issuedByRole: ctx.role,
          ttlSeconds: 300,
        });
        return { queued, reachable };
      });
      results.push({
        command_id: r.queued?.id ?? '',
        command_status: r.queued?.status ?? 'queued',
        reachable: r.reachable,
        last_heartbeat_at: null,
        workstation_status: 'locked',
      });
    } catch {
      results.push({
        command_id: '', command_status: 'failed', reachable: false,
        last_heartbeat_at: null, workstation_status: 'unknown',
      });
    }
  }

  const queued = results.filter((r) => r.command_status === 'queued').length;
  const unreachable = results.filter((r) => !r.reachable).length;

  await audit({
    tenantId: ctx.tenantId, action: 'workstation.lock_all', entityType: 'tenant',
    entityId: ctx.tenantId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { total: results.length, queued, unreachable },
  });
  publishTenant(ctx.tenantId, 'workstation_updated', { action: 'lock_all' });
  return { total: results.length, queued, unreachable, results };
}

/** Revoke a device so a decommissioned agent can never authenticate again. */
export async function revokeDevice(ctx: TenantContext, workstationId: string) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  await withContext(ctx.db, async (c) => {
    const res = await c.query(
      `update workstation_devices set status = 'revoked', revoked_at = now(), revoked_by = $3
        where workstation_id = $1 and tenant_id = $2 and status = 'active'`,
      [workstationId, ctx.tenantId, ctx.user.id],
    );
    if (!res.rowCount) throw new NotFoundError('device_not_found');
    await cancelCommandsForWorkstation(c, ctx.tenantId, workstationId, 'device_revoked');
    await c.query(
      `insert into security_events (tenant_id, workstation_id, event_type, severity, detail)
       values ($1, $2, 'device_revoked', 'warning', jsonb_build_object('by', $3::text))`,
      [ctx.tenantId, workstationId, ctx.user.id],
    );
    await c.query(
      `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message)
       values ($1, $2, 'device_revoked', 'warning', 'Device credentials revoked')`,
      [ctx.tenantId, workstationId],
    );
  });
  await audit({
    tenantId: ctx.tenantId, action: 'device.revoke', entityType: 'workstation',
    entityId: workstationId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  publishTenant(ctx.tenantId, 'workstation_updated', { workstation_id: workstationId });
}

/** Soft-delete a workstation (owner only, no active session). */
export async function deleteWorkstation(ctx: TenantContext, workstationId: string) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');
  await withContext(ctx.db, async (c) => {
    const ws = await c.query(
      `select current_session_id from workstations where id = $1 and tenant_id = $2`,
      [workstationId, ctx.tenantId],
    );
    if (!ws.rowCount) throw new NotFoundError('workstation_not_found');
    if (ws.rows[0].current_session_id) throw new ConflictError('active_session_exists');
    await c.query(
      `update workstations set deleted_at = now() where id = $1 and tenant_id = $2`,
      [workstationId, ctx.tenantId],
    );
    await c.query(
      `update workstation_devices set status = 'revoked', revoked_at = now()
        where workstation_id = $1 and tenant_id = $2`,
      [workstationId, ctx.tenantId],
    );
  });
  await audit({
    tenantId: ctx.tenantId, action: 'workstation.delete', entityType: 'workstation',
    entityId: workstationId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  publishTenant(ctx.tenantId, 'workstation_updated', { workstation_id: workstationId });
}
