/**
 * Session lifecycle service: extend, terminate, pause, resume.
 * Every mutation is logged; every extension re-issues a signed lease so the
 * agent enforces the NEW expiry locally.
 */
import {
  withContext, NotFoundError, ConflictError, ForbiddenError, BadRequestError,
} from '@lib/db';
import { queueCommand } from '@lib/commands';
import { issueLease } from '@lib/lease';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import { loadPricing, quoteExtension } from './pricing-service';
import type { TenantContext } from '@lib/auth';

export async function listSessions(ctx: TenantContext, filters: { status?: string; limit?: number } = {}) {
  return withContext(ctx.db, async (c) => {
    const params: unknown[] = [ctx.tenantId];
    let where = 's.tenant_id = $1';
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status);
      where += ` and s.status = $${params.length}`;
    }
    params.push(Math.min(filters.limit ?? 50, 200));
    const res = await c.query(
      `select s.*, w.code as workstation_code, w.name as workstation_name,
              pr.full_name as attendant_name,
              case when s.expires_at is not null and s.status in ('active','authorized','paused')
                   then greatest(0, floor(extract(epoch from (s.expires_at - now()))))::int
                   else null end as remaining_seconds
         from browsing_sessions s
         join workstations w on w.id = s.workstation_id
         left join profiles pr on pr.id = s.attendant_id
        where ${where}
        order by s.created_at desc
        limit $${params.length}`,
      params,
    );
    return res.rows;
  });
}

export async function getSession(ctx: TenantContext, sessionId: string) {
  const rows = await withContext(ctx.db, (c) =>
    c.query(
      `select s.*, w.code as workstation_code, w.name as workstation_name,
              case when s.expires_at is not null and s.status in ('active','authorized','paused')
                   then greatest(0, floor(extract(epoch from (s.expires_at - now()))))::int
                   else null end as remaining_seconds
         from browsing_sessions s
         join workstations w on w.id = s.workstation_id
        where s.id = $1 and s.tenant_id = $2`,
      [sessionId, ctx.tenantId],
    ),
  );
  if (!rows.rowCount) throw new NotFoundError('session_not_found');
  return rows.rows[0];
}

export interface ExtendInput {
  minutes: number;
  reason: 'paid' | 'complimentary';
  amount_received?: number;
  notes?: string;
}

/**
 * Extend an active session. Paid extensions create a cash payment record for
 * the received amount; complimentary extensions require owner permission.
 */
export async function extendSession(ctx: TenantContext, sessionId: string, input: ExtendInput) {
  if (ctx.role === 'attendant' && !ctx.permissions.extend_sessions) {
    throw new ForbiddenError('missing_permission');
  }
  if (input.reason === 'complimentary' && ctx.role !== 'owner') {
    // Owners may configure complimentary extensions for attendants, but the
    // default policy restricts them to owners.
    const settings = await withContext(ctx.db, (c) =>
      c.query(`select complimentary_extensions_allowed from business_settings where tenant_id = $1`, [ctx.tenantId]),
    );
    if (!settings.rows[0]?.complimentary_extensions_allowed) {
      throw new ForbiddenError('complimentary_extension_owner_only');
    }
  }

  const result = await withContext(ctx.db, async (c) => {
    const s = await c.query(
      `select * from browsing_sessions where id = $1 and tenant_id = $2 for update`,
      [sessionId, ctx.tenantId],
    );
    if (!s.rowCount) throw new NotFoundError('session_not_found');
    const session = s.rows[0];
    if (!['authorized', 'active', 'paused'].includes(session.status)) {
      throw new ConflictError('session_not_active');
    }

    // Server-side price for the extension (paid extensions).
    let paymentId: string | null = null;
    if (input.reason === 'paid') {
      const pricing = await loadPricing(ctx.tenantId, c);
      const q = quoteExtension(pricing.config, input.minutes);
      if (!q.ok || q.amount === undefined) throw new BadRequestError(q.error ?? 'quote_failed');
      const received = input.amount_received ?? q.amount;
      if (received < q.amount) throw new BadRequestError('insufficient_amount');
      const pay = await c.query(
        `insert into payments
           (tenant_id, workstation_id, session_id, reference, method, amount, currency,
            status, handled_by, paid_at, idempotency_key)
         values ($1,$2,$3,$4,'cash',$5,$6,'successful',$7, now(), $8)
         returning id`,
        [
          ctx.tenantId, session.workstation_id, sessionId,
          `PAY-EXT-${Date.now().toString(36).toUpperCase()}`,
          received, session.currency ?? 'KES', ctx.user.id, `ext:${sessionId}:${Date.now()}`,
        ],
      );
      paymentId = pay.rows[0].id;
      await c.query(
        `insert into payment_attempts (tenant_id, payment_id, attempt_type, provider, status, amount)
         values ($1,$2,'cash_confirmation','manual','success',$3)`,
        [ctx.tenantId, paymentId, received],
      );
    }

    const prevExpires = session.expires_at;
    // Extension applies from now (or from current expiry if still in future).
    const base = session.status === 'paused' && session.paused_remaining_seconds
      ? new Date(Date.now() + session.paused_remaining_seconds * 1000)
      : new Date(Math.max(Date.now(), new Date(prevExpires ?? Date.now()).getTime()));
    const newExpires = new Date(base.getTime() + input.minutes * 60_000);

    await c.query(
      `update browsing_sessions
          set expires_at = $2,
              status = case when status = 'paused' then 'active' else status end,
              paused_remaining_seconds = null,
              paused_at = null
        where id = $1`,
      [sessionId, newExpires],
    );
    await c.query(
      `insert into session_extensions
         (tenant_id, session_id, payment_id, extended_minutes, reason,
          previous_expires_at, new_expires_at, notes, approved_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        ctx.tenantId, sessionId, paymentId, input.minutes, input.reason,
        prevExpires, newExpires, input.notes ?? null, ctx.user.id,
      ],
    );

    const lease = await issueLease(c, {
      id: sessionId,
      tenant_id: ctx.tenantId,
      workstation_id: session.workstation_id,
      expires_at: newExpires,
    });

    let commandId: string | null = null;
    try {
      const cmd = await queueCommand(c, {
        tenantId: ctx.tenantId,
        workstationId: session.workstation_id,
        type: 'EXTEND_SESSION',
        payload: {
          session_id: sessionId,
          new_expires_at: newExpires.toISOString(),
          lease: { payload: lease.payload, signature: lease.signature },
        },
        issuedBy: ctx.user.id,
        issuedByRole: ctx.role,
        ttlSeconds: 120,
      });
      commandId = cmd.id;
    } catch (err) {
      console.warn('[session] extend command not queued:', (err as Error).message);
    }

    await c.query(
      `select app.notify($1, 'session_extended', 'Session extended',
                         $2 || ' additional minutes granted.', 'info',
                         'session', $3::text, '{}'::jsonb, '{owner,attendant}')`,
      [ctx.tenantId, input.minutes, sessionId],
    );

    return { new_expires_at: newExpires.toISOString(), payment_id: paymentId, command_id: commandId, previous_expires_at: prevExpires };
  });

  await audit({
    tenantId: ctx.tenantId, action: 'session.extend', entityType: 'session',
    entityId: sessionId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { minutes: input.minutes, reason: input.reason, amount: input.amount_received ?? null },
  });
  publishTenant(ctx.tenantId, 'session_updated', { session_id: sessionId, action: 'extended' });
  publishTenant(ctx.tenantId, 'workstation_updated', {});
  return result;
}

export async function terminateSession(ctx: TenantContext, sessionId: string, reason?: string) {
  if (ctx.role === 'attendant' && !ctx.permissions.terminate_sessions) {
    throw new ForbiddenError('missing_permission');
  }

  const result = await withContext(ctx.db, async (c) => {
    const s = await c.query(
      `select * from browsing_sessions where id = $1 and tenant_id = $2 for update`,
      [sessionId, ctx.tenantId],
    );
    if (!s.rowCount) throw new NotFoundError('session_not_found');
    const session = s.rows[0];
    if (!['authorized', 'active', 'paused'].includes(session.status)) {
      throw new ConflictError('session_not_active');
    }

    await c.query(
      `update browsing_sessions
          set status = 'terminated', ended_at = now(), end_reason = $2
        where id = $1`,
      [sessionId, reason ?? 'terminated_by_operator'],
    );
    await c.query(
      `update workstations set current_session_id = null where id = $1 and tenant_id = $2`,
      [session.workstation_id, ctx.tenantId],
    );

    let commandId: string | null = null;
    try {
      const cmd = await queueCommand(c, {
        tenantId: ctx.tenantId,
        workstationId: session.workstation_id,
        type: 'TERMINATE_SESSION',
        payload: { session_id: sessionId, reason: reason ?? 'terminated_by_operator' },
        issuedBy: ctx.user.id,
        issuedByRole: ctx.role,
        ttlSeconds: 120,
      });
      commandId = cmd.id;
    } catch { /* offline: lease will expire locally */ }

    await c.query(
      `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
       values ($1,$2,'session_terminated','warning','Session terminated by operator',$3::jsonb)`,
      [ctx.tenantId, session.workstation_id, JSON.stringify({ session_id: sessionId })],
    );
    return { command_id: commandId, workstation_id: session.workstation_id };
  });

  await audit({
    tenantId: ctx.tenantId, action: 'session.terminate', entityType: 'session',
    entityId: sessionId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { reason: reason ?? null },
  });
  publishTenant(ctx.tenantId, 'session_updated', { session_id: sessionId, status: 'terminated' });
  return result;
}

export async function pauseSession(ctx: TenantContext, sessionId: string) {
  if (ctx.role === 'attendant' && !ctx.permissions.extend_sessions) throw new ForbiddenError('missing_permission');
  const result = await withContext(ctx.db, async (c) => {
    const s = await c.query(
      `select * from browsing_sessions where id = $1 and tenant_id = $2 for update`,
      [sessionId, ctx.tenantId],
    );
    if (!s.rowCount) throw new NotFoundError('session_not_found');
    const session = s.rows[0];
    if (session.status !== 'active') throw new ConflictError('session_not_active');
    const remaining = session.expires_at
      ? Math.max(0, Math.floor((new Date(session.expires_at).getTime() - Date.now()) / 1000))
      : 0;
    await c.query(
      `update browsing_sessions
          set status = 'paused', paused_at = now(), paused_remaining_seconds = $2
        where id = $1`,
      [sessionId, remaining],
    );
    let commandId: string | null = null;
    try {
      const cmd = await queueCommand(c, {
        tenantId: ctx.tenantId, workstationId: session.workstation_id,
        type: 'PAUSE_SESSION', payload: { session_id: sessionId },
        issuedBy: ctx.user.id, issuedByRole: ctx.role, ttlSeconds: 60,
      });
      commandId = cmd.id;
    } catch { /* offline */ }
    return { command_id: commandId, paused_remaining_seconds: remaining };
  });
  await audit({
    tenantId: ctx.tenantId, action: 'session.pause', entityType: 'session',
    entityId: sessionId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  publishTenant(ctx.tenantId, 'session_updated', { session_id: sessionId, status: 'paused' });
  return result;
}

export async function resumeSession(ctx: TenantContext, sessionId: string) {
  if (ctx.role === 'attendant' && !ctx.permissions.extend_sessions) throw new ForbiddenError('missing_permission');
  const result = await withContext(ctx.db, async (c) => {
    const s = await c.query(
      `select * from browsing_sessions where id = $1 and tenant_id = $2 for update`,
      [sessionId, ctx.tenantId],
    );
    if (!s.rowCount) throw new NotFoundError('session_not_found');
    const session = s.rows[0];
    if (session.status !== 'paused') throw new ConflictError('session_not_paused');
    const remaining = session.paused_remaining_seconds ?? 0;
    const newExpires = new Date(Date.now() + remaining * 1000);
    await c.query(
      `update browsing_sessions
          set status = 'active', expires_at = $2, paused_remaining_seconds = null, paused_at = null
        where id = $1`,
      [sessionId, newExpires],
    );
    const lease = await issueLease(c, {
      id: sessionId, tenant_id: ctx.tenantId,
      workstation_id: session.workstation_id, expires_at: newExpires,
    });
    let commandId: string | null = null;
    try {
      const cmd = await queueCommand(c, {
        tenantId: ctx.tenantId, workstationId: session.workstation_id,
        type: 'RESUME_SESSION',
        payload: { session_id: sessionId, lease: { payload: lease.payload, signature: lease.signature } },
        issuedBy: ctx.user.id, issuedByRole: ctx.role, ttlSeconds: 60,
      });
      commandId = cmd.id;
    } catch { /* offline */ }
    return { command_id: commandId, expires_at: newExpires.toISOString() };
  });
  await audit({
    tenantId: ctx.tenantId, action: 'session.resume', entityType: 'session',
    entityId: sessionId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  publishTenant(ctx.tenantId, 'session_updated', { session_id: sessionId, status: 'active' });
  return result;
}
