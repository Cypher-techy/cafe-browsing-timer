/**
 * Customer session request service: kiosk-side quote + request creation,
 * and owner/attendant list/approve/reject/cancel operations.
 *
 * A CASH request NEVER unlocks anything by itself: it waits for an authorized
 * approver to confirm the actual amount received (see payment-service).
 */
import {
  withContext, NotFoundError, ConflictError, BadRequestError, ForbiddenError,
} from '@lib/db';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import { newRequestCode } from '@lib/refs';
import { quote } from './pricing-service';
import type { TenantContext } from '@lib/auth';

// --- Public workstation resolution (kiosk) -----------------------------------

export interface PublicWorkstation {
  tenant_id: string;
  workstation_id: string;
  code: string;
  name: string;
  status: string;
  operating_system: string;
  business_name: string;
  logo_mime: string | null;
  welcome_message: string;
  currency: string;
  allow_cash: boolean;
  allow_mpesa: boolean;
  allow_self_selection: boolean;
  extension_allowed: boolean;
}

export async function resolvePublicWorkstation(code: string): Promise<PublicWorkstation | null> {
  // SECURITY DEFINER lookup: the kiosk has no session/tenant context, and RLS
  // would hide cross-tenant rows from app_api (see migration 027).
  const rows = await withContext({ role: 'service' }, (c) =>
    c.query(`select * from app.public_workstation_info($1)`, [code]),
  );
  const r = rows.rows[0];
  if (!r || r.tenant_status !== 'active') return null;
  return {
    tenant_id: r.tenant_id,
    workstation_id: r.workstation_id,
    code: r.code,
    name: r.name,
    status: r.status,
    operating_system: r.operating_system,
    business_name: r.business_name ?? 'Cyber Cafe',
    logo_mime: r.logo_mime,
    welcome_message: r.welcome_message,
    currency: r.currency ?? 'KES',
    allow_cash: r.allow_cash_payments !== false,
    allow_mpesa: r.allow_mpesa_payments === true,
    allow_self_selection: r.allow_customer_self_selection !== false,
    extension_allowed: r.session_extension_allowed !== false,
  };
}

// --- Kiosk: quote + create request -------------------------------------------

export interface CreateRequestInput {
  duration_minutes?: number;
  package_id?: string;
  payment_method: 'cash' | 'mpesa';
  phone?: string;
  idempotency_key?: string;
}

export async function createCustomerRequest(
  ws: PublicWorkstation,
  input: CreateRequestInput,
) {
  const ctx = { tenantId: ws.tenant_id, role: 'kiosk' as const, workstationId: ws.workstation_id };

  return withContext(ctx, async (c) => {
    // One live request per workstation at a time.
    const live = await c.query(
      `select id, status from customer_session_requests
        where workstation_id = $1 and tenant_id = $2
          and status in ('awaiting_payment','awaiting_cash_confirmation','mpesa_pending')
        limit 1`,
      [ws.workstation_id, ws.tenant_id],
    );
    if (live.rowCount) {
      throw new ConflictError('request_already_pending');
    }

    // No new requests while a session is live on this workstation.
    const sess = await c.query(
      `select id from browsing_sessions
        where workstation_id = $1 and status in ('authorized','active','paused') limit 1`,
      [ws.workstation_id],
    );
    if (sess.rowCount) throw new ConflictError('session_already_active');

    if (input.payment_method === 'mpesa' && !ws.allow_mpesa) {
      throw new BadRequestError('mpesa_not_enabled');
    }
    if (input.payment_method === 'cash' && !ws.allow_cash) {
      throw new BadRequestError('cash_not_enabled');
    }
    if (!ws.allow_self_selection && input.payment_method !== 'cash') {
      // Attendant-assisted flow: self selection disabled means the customer
      // must speak to staff; direct API creation stays owner/attendant only.
      throw new ForbiddenError('self_selection_disabled');
    }

    const q = await quote(ws.tenant_id, {
      duration_minutes: input.duration_minutes,
      package_id: input.package_id,
    }, c);
    if (!q.ok || q.amount === undefined || q.duration_minutes === undefined) {
      throw new BadRequestError(q.error ?? 'quote_failed');
    }

    const expiryMinutes = 15;
    const code = newRequestCode();
    const status = input.payment_method === 'cash' ? 'awaiting_cash_confirmation' : 'awaiting_payment';

    const ins = await c.query(
      `insert into customer_session_requests
         (tenant_id, workstation_id, request_code, duration_minutes, quoted_amount,
          currency, payment_method, status, customer_phone, pricing_snapshot,
          idempotency_key, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11, now() + make_interval(mins => $12))
       returning *`,
      [
        ws.tenant_id, ws.workstation_id, code, q.duration_minutes, q.amount,
        q.currency, input.payment_method, status, input.phone ?? null,
        JSON.stringify({
          billing_method: q.pricing.config.billing_method,
          hourly_rate: q.pricing.config.hourly_rate,
          per_minute_rate: q.pricing.config.per_minute_rate,
          session_rate: q.pricing.config.session_rate,
          rounding_policy: q.pricing.config.rounding_policy,
          source: q.source,
          package_id: q.package_id ?? null,
        }),
        input.idempotency_key ?? null, expiryMinutes,
      ],
    ).catch((err: Error & { code?: string }) => {
      if (err.code === '23505') throw new ConflictError('duplicate_request');
      if (err.message.includes('uq_requests_one_live')) throw new ConflictError('request_already_pending');
      throw err;
    });
    const request = ins.rows[0];

    await c.query(
      `select app.notify($1, 'new_customer_request', 'New customer request',
                         $2 || ' requested ' || $3 || ' minutes (' || $4 || ' ' || $5 || ') via ' || $6,
                         'info', 'request', $7::text,
                         jsonb_build_object('workstation_code', $8::text, 'amount', $9::numeric, 'duration', $10::int),
                         '{owner,attendant}')`,
      [
        ws.tenant_id, ws.code, request.duration_minutes, request.quoted_amount,
        request.currency, request.payment_method, request.id, ws.code,
        request.quoted_amount, request.duration_minutes,
      ],
    );

    return request;
  });
}

export async function getRequestStatus(ws: PublicWorkstation, requestId: string) {
  const ctx = { tenantId: ws.tenant_id, role: 'kiosk' as const, workstationId: ws.workstation_id };
  return withContext(ctx, async (c) => {
    const r = await c.query(
      `select id, request_code, status, duration_minutes, approved_duration_minutes,
              quoted_amount, actual_amount_received, payment_method, currency,
              created_at, expires_at
         from customer_session_requests
        where id = $1 and workstation_id = $2 and tenant_id = $3`,
      [requestId, ws.workstation_id, ws.tenant_id],
    );
    if (!r.rowCount) throw new NotFoundError('request_not_found');
    const request = r.rows[0];

    let session: Record<string, unknown> | null = null;
    if (['approved'].includes(request.status)) {
      const s = await c.query(
        `select id, status, expires_at, started_at, approved_duration_minutes
           from browsing_sessions
          where request_id = $1 and workstation_id = $2
          order by created_at desc limit 1`,
        [requestId, ws.workstation_id],
      );
      if (s.rowCount) {
        const row = s.rows[0];
        const remaining = row.expires_at
          ? Math.max(0, Math.floor((new Date(row.expires_at).getTime() - Date.now()) / 1000))
          : 0;
        session = { ...row, remaining_seconds: remaining };
      }
    }
    return { request, session };
  });
}

// --- Dashboard: list / reject / cancel ---------------------------------------

export async function listRequests(ctx: TenantContext, filters: { status?: string; limit?: number } = {}) {
  return withContext(ctx.db, async (c) => {
    const params: unknown[] = [ctx.tenantId];
    let where = 'r.tenant_id = $1';
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status);
      where += ` and r.status = $${params.length}`;
    }
    params.push(Math.min(filters.limit ?? 50, 200));
    const res = await c.query(
      `select r.*, w.code as workstation_code, w.name as workstation_name,
              p.full_name as handled_by_name,
              (r.expires_at > now()) as not_expired
         from customer_session_requests r
         join workstations w on w.id = r.workstation_id
         left join profiles p on p.id = r.handled_by
        where ${where}
        order by r.created_at desc
        limit $${params.length}`,
      params,
    );
    return res.rows;
  });
}

export async function rejectRequest(
  ctx: TenantContext,
  requestId: string,
  reason?: string,
) {
  const row = await withContext(ctx.db, async (c) => {
    const r = await c.query(
      `select * from customer_session_requests
        where id = $1 and tenant_id = $2 for update`,
      [requestId, ctx.tenantId],
    );
    if (!r.rowCount) throw new NotFoundError('request_not_found');
    const request = r.rows[0];
    if (!['awaiting_payment', 'awaiting_cash_confirmation', 'mpesa_pending'].includes(request.status)) {
      throw new ConflictError('already_processed');
    }
    const upd = await c.query(
      `update customer_session_requests
          set status = 'rejected', rejected_reason = $2, handled_by = $3, updated_at = now()
        where id = $1 returning *`,
      [requestId, reason ?? null, ctx.user.id],
    );
    if (request.payment_method === 'mpesa') {
      await c.query(
        `update payments set status = 'cancelled', updated_at = now()
          where request_id = $1 and status = 'pending'`,
        [requestId],
      );
    }
    await c.query(
      `select app.notify($1, 'new_customer_request', 'Request rejected',
                         'A customer request was rejected.', 'warning',
                         'request', $2::text, '{}'::jsonb, '{owner,attendant}')`,
      [ctx.tenantId, requestId],
    );
    return upd.rows[0];
  });

  await audit({
    tenantId: ctx.tenantId, action: 'request.reject', entityType: 'request',
    entityId: requestId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { reason: reason ?? null },
  });
  publishTenant(ctx.tenantId, 'request_updated', { request_id: requestId, status: 'rejected' });
  return row;
}

export async function cancelRequest(ctx: TenantContext, requestId: string) {
  const row = await withContext(ctx.db, async (c) => {
    const r = await c.query(
      `select * from customer_session_requests
        where id = $1 and tenant_id = $2 for update`,
      [requestId, ctx.tenantId],
    );
    if (!r.rowCount) throw new NotFoundError('request_not_found');
    const request = r.rows[0];
    if (!['awaiting_payment', 'awaiting_cash_confirmation', 'mpesa_pending'].includes(request.status)) {
      throw new ConflictError('already_processed');
    }
    const upd = await c.query(
      `update customer_session_requests
          set status = 'cancelled', handled_by = $3, updated_at = now()
        where id = $1 and tenant_id = $2 returning *`,
      [requestId, ctx.tenantId, ctx.user.id],
    );
    await c.query(
      `update payments set status = 'cancelled', updated_at = now()
        where request_id = $1 and status = 'pending'`,
      [requestId],
    );
    return upd.rows[0];
  });

  await audit({
    tenantId: ctx.tenantId, action: 'request.cancel', entityType: 'request',
    entityId: requestId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
  });
  publishTenant(ctx.tenantId, 'request_updated', { request_id: requestId, status: 'cancelled' });
  return row;
}
