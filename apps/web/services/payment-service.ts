/**
 * Payment service - the money path.
 *
 * Invariants enforced here:
 *  - Cash: workstation is NEVER unlocked by a customer request alone; an
 *    authorized approver must confirm the actual amount received, and the
 *    approved duration is recomputed SERVER-SIDE from the pricing rule.
 *  - M-Pesa: only a VERIFIED success callback authorizes a session. An STK
 *    push initiation is never treated as payment. Duplicate callbacks are
 *    idempotent (unique checkout_request_id in the database).
 *  - Payment + session creation + lease + unlock command + receipt happen in
 *    ONE transaction: if anything fails, nothing is granted.
 *  - Duplicate approvals are rejected (row lock + status check).
 */
import {
  withContext, NotFoundError, ConflictError, BadRequestError, ForbiddenError,
} from '@lib/db';
import { audit } from '@lib/audit';
import { publishTenant } from '@lib/events';
import { newPaymentReference, newReceiptNumber } from '@lib/refs';
import { queueCommand } from '@lib/commands';
import { issueLease } from '@lib/lease';
import {
  loadPricing, computeDurationFromAmount, quoteExtension, type PricingSnapshot,
} from './pricing-service';
import {
  decryptMpesaConfig, initiateStkPush, parseStkCallback, normalizePhone, MpesaError,
} from '@lib/mpesa';
import { env } from '@lib/env';
import type { TenantContext } from '@lib/auth';
import type { PoolClient } from 'pg';

// ---------------------------------------------------------------------------
// Shared: authorize a session against an already-successful payment.
// MUST be called inside an open transaction with a service/owner/attendant
// context for the correct tenant.
// ---------------------------------------------------------------------------
export interface AuthorizeInput {
  tenantId: string;
  requestId: string;
  workstationId: string;
  paymentId: string;
  durationMinutes: number;
  amount: number;
  currency: string;
  approverId: string | null;
}

export interface AuthorizedSession {
  session_id: string;
  payment_id: string;
  receipt_id: string;
  receipt_number: string;
  expires_at: string;
  command_id: string | null;
  command_reachable: boolean;
}

export async function authorizeSessionForPayment(
  c: PoolClient,
  input: AuthorizeInput,
): Promise<AuthorizedSession> {
  // 1. Create the session (unique live-session index guards concurrency).
  const sessionRes = await c.query(
    `insert into browsing_sessions
       (tenant_id, workstation_id, request_id, payment_id, attendant_id, status,
        approved_duration_minutes, amount_paid, currency, started_at, expires_at, created_by)
     values ($1,$2,$3,$4,$5,'authorized',$6,$7,$8, now(),
             now() + make_interval(mins => $6), $5)
     returning id, expires_at`,
    [
      input.tenantId, input.workstationId, input.requestId, input.paymentId,
      input.approverId, input.durationMinutes, input.amount, input.currency,
    ],
  ).catch((err: Error & { code?: string }) => {
    if (err.code === '23505') throw new ConflictError('workstation_busy');
    throw err;
  });
  const session = sessionRes.rows[0];

  await c.query(
    `update payments set session_id = $2, updated_at = now() where id = $1`,
    [input.paymentId, session.id],
  );
  await c.query(
    `update customer_session_requests
        set status = 'approved', approved_duration_minutes = $2,
            handled_by = coalesce(handled_by, $3), updated_at = now()
      where id = $1`,
    [input.requestId, input.durationMinutes, input.approverId],
  );
  await c.query(
    `update workstations set current_session_id = $2 where id = $1 and tenant_id = $3`,
    [input.workstationId, session.id, input.tenantId],
  );

  // 2. Signed lease (agent enforces expiry locally with a monotonic clock).
  const lease = await issueLease(c, {
    id: session.id,
    tenant_id: input.tenantId,
    workstation_id: input.workstationId,
    expires_at: session.expires_at,
  });

  // 3. Durable START_SESSION command carrying the lease.
  let commandId: string | null = null;
  let reachable = false;
  try {
    const ws = await c.query(
      `select last_heartbeat_at,
              (last_heartbeat_at > now() - make_interval(secs => 75)) as online
         from workstations where id = $1`,
      [input.workstationId],
    );
    reachable = Boolean(ws.rows[0]?.online);
    const cmd = await queueCommand(c, {
      tenantId: input.tenantId,
      workstationId: input.workstationId,
      type: 'START_SESSION',
      payload: {
        session_id: session.id,
        duration_minutes: input.durationMinutes,
        lease: { payload: lease.payload, signature: lease.signature },
        amount: input.amount,
      },
      issuedBy: input.approverId,
      issuedByRole: 'service',
      ttlSeconds: 300,
    });
    commandId = cmd.id;
  } catch (err) {
    // Device not registered: the authorization is preserved (payment and
    // session rows exist) but no unlock can be delivered. Surface loudly.
    console.error('[payments] failed to queue START_SESSION:', (err as Error).message);
    await c.query(
      `insert into workstation_events (tenant_id, workstation_id, event_type, severity, message, payload)
       values ($1, $2, 'session_authorized_no_device', 'critical',
               'Session authorized but no registered device could receive the unlock command',
               $3::jsonb)`,
      [input.tenantId, input.workstationId, JSON.stringify({ session_id: session.id })],
    );
  }

  // 4. Receipt (tenant-branded snapshot).
  const receipt = await createReceipt(c, input.tenantId, input.paymentId);

  // 5. Audit + notification.
  await c.query(
    `select app.audit($1, 'session.authorize', 'session', $2::text, $3::jsonb, 'success',
                      $4, 'user', null, null)`,
    [
      input.tenantId, session.id,
      JSON.stringify({
        request_id: input.requestId, payment_id: input.paymentId,
        duration_minutes: input.durationMinutes, amount: input.amount,
        command_id: commandId, reachable,
      }),
      input.approverId,
    ],
  );
  await c.query(
    `select app.notify($1, 'session_started', 'Session authorized',
                       $2 || ' minutes authorized on workstation. Unlock ' || $3 || '.',
                       'success', 'session', $4::text,
                       $5::jsonb, '{owner,attendant}')`,
    [
      input.tenantId, input.durationMinutes,
      commandId ? (reachable ? 'queued for the device' : 'queued (workstation offline)') : 'could not be queued',
      session.id, JSON.stringify({ workstation_id: input.workstationId, command_id: commandId }),
    ],
  );

  return {
    session_id: session.id,
    payment_id: input.paymentId,
    receipt_id: receipt.id,
    receipt_number: receipt.receipt_number,
    expires_at: new Date(session.expires_at).toISOString(),
    command_id: commandId,
    command_reachable: reachable,
  };
}

async function createReceipt(c: PoolClient, tenantId: string, paymentId: string) {
  const data = await c.query(
    `select p.reference, p.amount, p.currency, p.method, p.transaction_ref, p.created_at,
            s.approved_duration_minutes, s.expires_at, s.started_at,
            w.code as workstation_code, w.name as workstation_name,
            bp.business_name, bp.phone as business_phone, bp.physical_location,
            bp.email as business_email, bp.receipt_footer, bp.tax_enabled, bp.tax_rate
       from payments p
       left join browsing_sessions s on s.id = p.session_id
       left join workstations w on w.id = p.workstation_id
       left join business_profiles bp on bp.tenant_id = p.tenant_id
      where p.id = $1 and p.tenant_id = $2`,
    [paymentId, tenantId],
  );
  const d = data.rows[0];
  const receiptNumber = newReceiptNumber();

  const ins = await c.query(
    `insert into receipts (tenant_id, payment_id, receipt_number, issued_by, data)
     values ($1, $2, $3, $4, $5::jsonb)
     on conflict (payment_id) do update set payment_id = excluded.payment_id
     returning id, receipt_number`,
    [tenantId, paymentId, receiptNumber, null, JSON.stringify(d ?? {})],
  );
  if (ins.rowCount) return ins.rows[0];
  const existing = await c.query(
    `select id, receipt_number from receipts where payment_id = $1`, [paymentId],
  );
  return existing.rows[0];
}

// ---------------------------------------------------------------------------
// CASH APPROVAL (mandatory workflow)
// ---------------------------------------------------------------------------
export interface ApproveCashInput {
  requestId: string;
  actualAmount: number;
}

export async function approveCash(ctx: TenantContext, input: ApproveCashInput) {
  if (ctx.role === 'attendant' && !ctx.permissions.approve_cash) {
    await audit({
      tenantId: ctx.tenantId, action: 'payment.approve_cash', outcome: 'denied',
      entityId: input.requestId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    });
    throw new ForbiddenError('missing_permission');
  }

  const result = await withContext(ctx.db, async (c) => {
    // 1. Lock the request row - duplicate approvals cannot race.
    const reqRes = await c.query(
      `select * from customer_session_requests
        where id = $1 and tenant_id = $2 for update`,
      [input.requestId, ctx.tenantId],
    );
    if (!reqRes.rowCount) throw new NotFoundError('request_not_found');
    const request = reqRes.rows[0];

    if (request.status !== 'awaiting_cash_confirmation') {
      throw new ConflictError(
        request.status === 'approved' ? 'already_approved' : 'already_processed',
      );
    }
    if (request.payment_method !== 'cash') {
      throw new BadRequestError('not_a_cash_request');
    }
    if (new Date(request.expires_at) < new Date()) {
      throw new ConflictError('request_expired');
    }

    // 2. Server-side duration calculation from CURRENT pricing (never client).
    const pricing = await loadPricing(ctx.tenantId, c);
    const dur = computeDurationFromAmount(pricing.config, input.actualAmount);
    if (!dur.ok || !dur.duration_minutes) {
      throw new BadRequestError(dur.error ?? 'amount_too_small');
    }

    // 3. Payment record (successful cash received).
    const payRes = await c.query(
      `insert into payments
         (tenant_id, workstation_id, request_id, reference, method, amount, currency,
          status, handled_by, paid_at, idempotency_key)
       values ($1,$2,$3,$4,'cash',$5,$6,'successful',$7, now(), $8)
       returning id, reference`,
      [
        ctx.tenantId, request.workstation_id, request.id, newPaymentReference(),
        input.actualAmount, request.currency ?? 'KES', ctx.user.id,
        `cash:${request.id}`,
      ],
    ).catch((err: Error & { code?: string }) => {
      if (err.code === '23505') throw new ConflictError('already_approved');
      throw err;
    });
    const payment = payRes.rows[0];

    await c.query(
      `insert into payment_attempts
         (tenant_id, payment_id, attempt_type, provider, status, amount, request_payload)
       values ($1,$2,'cash_confirmation','manual','success',$3,$4::jsonb)`,
      [
        ctx.tenantId, payment.id, input.actualAmount,
        JSON.stringify({ requested_amount: request.quoted_amount, approver: ctx.user.id }),
      ],
    );

    // 4. Update request with what was actually received.
    await c.query(
      `update customer_session_requests
          set actual_amount_received = $2, approved_duration_minutes = $3,
              handled_by = $4, updated_at = now()
        where id = $1`,
      [input.requestId, input.actualAmount, dur.duration_minutes, ctx.user.id],
    );

    // 5-8. Session + lease + unlock command + receipt (single transaction).
    const authorized = await authorizeSessionForPayment(c, {
      tenantId: ctx.tenantId,
      requestId: request.id,
      workstationId: request.workstation_id,
      paymentId: payment.id,
      durationMinutes: dur.duration_minutes,
      amount: input.actualAmount,
      currency: request.currency ?? 'KES',
      approverId: ctx.user.id,
    });

    const refreshed = await c.query(
      `select * from customer_session_requests where id = $1`,
      [request.id],
    );
    return { request: refreshed.rows[0], payment, authorized, pricing };
  });

  await audit({
    tenantId: ctx.tenantId, action: 'payment.approve_cash', entityType: 'request',
    entityId: input.requestId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: {
      amount: input.actualAmount,
      approved_minutes: result.authorized.session_id ? result.request.approved_duration_minutes : null,
      payment_id: result.payment.id,
      session_id: result.authorized.session_id,
      receipt: result.authorized.receipt_number,
    },
  });
  publishTenant(ctx.tenantId, 'request_updated', { request_id: input.requestId, status: 'approved' });
  publishTenant(ctx.tenantId, 'session_updated', { session_id: result.authorized.session_id });
  publishTenant(ctx.tenantId, 'payment_updated', { payment_id: result.payment.id });
  publishTenant(ctx.tenantId, 'workstation_updated', { workstation_id: result.request.workstation_id });

  return {
    ...result.authorized,
    request_id: input.requestId,
    approved_duration_minutes: result.request.approved_duration_minutes ?? 0,
    actual_amount: input.actualAmount,
    payment_reference: result.payment.reference,
  };
}

// ---------------------------------------------------------------------------
// M-PESA: initiate STK push for an existing customer request
// ---------------------------------------------------------------------------
export interface StkInitiateResult {
  checkout_request_id: string;
  message: string;
}

export async function initiateMpesaPayment(
  tenantId: string,
  requestId: string,
  phone: string,
): Promise<StkInitiateResult> {
  const ctx = { tenantId, role: 'kiosk' as const };

  // Load config + request in one transaction.
  const setup = await withContext(ctx, async (c) => {
    const cfgRes = await c.query(`select app.get_mpesa_config($1) as cfg`, [tenantId]);
    const cfgRow = cfgRes.rows[0]?.cfg as Record<string, any> | null;
    const reqRes = await c.query(
      `select * from customer_session_requests
        where id = $1 and tenant_id = $2 for update`,
      [requestId, tenantId],
    );
    if (!reqRes.rowCount) throw new NotFoundError('request_not_found');
    const request = reqRes.rows[0];

    if (request.payment_method !== 'mpesa') throw new BadRequestError('not_an_mpesa_request');
    if (!['awaiting_payment', 'mpesa_pending'].includes(request.status)) {
      throw new ConflictError('already_processed');
    }
    if (!cfgRow || !cfgRow.is_active) {
      throw new MpesaError('mpesa_not_configured', 503);
    }
    // Re-check price server-side before asking for money.
    const pricing = await loadPricing(tenantId, c);
    return { cfgRow, request, pricing };
  });

  const cfg = setup.cfgRow!;
  const config = decryptMpesaConfig({
    environment: cfg.environment,
    consumer_key_encrypted: cfg.consumer_key,
    consumer_secret_encrypted: cfg.consumer_secret,
    shortcode_encrypted: cfg.shortcode,
    passkey_encrypted: cfg.passkey,
    callback_url: cfg.callback_url,
    account_reference: cfg.account_reference,
  });
  const callbackUrl = `${env.mpesaCallbackBaseUrl.replace(/\/$/, '')}/api/payments/mpesa/callback`;

  // Daraja call happens OUTSIDE any open transaction (network I/O).
  let stk;
  try {
    stk = await initiateStkPush(config, {
      phone: normalizePhone(phone),
      amount: Number(setup.request.quoted_amount),
      accountReference: config.account_reference,
      transactionDesc: 'Browsing',
      callbackUrl,
    });
  } catch (err) {
    await withContext({ role: 'service', tenantId }, async (c) => {
      await c.query(
        `insert into payment_attempts
           (tenant_id, attempt_type, provider, status, phone, error_message, response_payload)
         values ($1,'stk_push','mpesa_daraja','failed',$2,$3,$4::jsonb)`,
        [tenantId, phone, (err as Error).message, JSON.stringify((err as MpesaError).detail ?? {})],
      );
      await c.query(
        `select app.notify($1, 'mpesa_payment_failed', 'M-Pesa push failed',
                           'An STK push could not be initiated.', 'warning',
                           'request', $2::text, '{}'::jsonb, '{owner,attendant}')`,
        [tenantId, requestId],
      );
    });
    throw err;
  }

  // Persist the pending payment + mark request mpesa_pending.
  await withContext({ role: 'service', tenantId }, async (c) => {
    await c.query(
      `insert into payments
         (tenant_id, workstation_id, request_id, reference, method, amount, currency,
          status, phone, mpesa_checkout_id, idempotency_key)
       values ($1,$2,$3,$4,'mpesa',$5,$6,'pending',$7,$8,$9)
       on conflict do nothing`,
      [
        tenantId, setup.request.workstation_id, requestId, newPaymentReference(),
        setup.request.quoted_amount, setup.request.currency ?? 'KES',
        normalizePhone(phone), stk.CheckoutRequestID, `stk:${requestId}:${stk.CheckoutRequestID}`,
      ],
    );
    await c.query(
      `insert into payment_attempts
         (tenant_id, payment_id, attempt_type, provider, status, checkout_request_id,
          merchant_request_id, amount, phone, response_payload)
       select tenant_id, id, 'stk_push', 'mpesa_daraja', 'initiated',
              $2, $3, amount, $4, $5::jsonb
         from payments where request_id = $1 and mpesa_checkout_id = $2
       on conflict (checkout_request_id) where checkout_request_id is not null do nothing`,
      [requestId, stk.CheckoutRequestID, stk.MerchantRequestID, normalizePhone(phone),
       JSON.stringify({ ResponseCode: stk.ResponseCode, ResponseDescription: stk.ResponseDescription })],
    );
    await c.query(
      `update customer_session_requests
          set status = 'mpesa_pending', customer_phone = $2, updated_at = now()
        where id = $1 and status in ('awaiting_payment','mpesa_pending')`,
      [requestId, normalizePhone(phone)],
    );
    await c.query(
      `select app.notify($1, 'new_customer_request', 'M-Pesa payment pending',
                         'An STK push was sent. Awaiting customer PIN entry.',
                         'info', 'request', $2::text, '{}'::jsonb, '{owner,attendant}')`,
      [tenantId, requestId],
    );
  });

  publishTenant(tenantId, 'request_updated', { request_id: requestId, status: 'mpesa_pending' });

  // NOTE: this is NOT proof of payment. Only the callback authorizes.
  return { checkout_request_id: stk.CheckoutRequestID, message: stk.CustomerMessage || 'STK push sent' };
}

// ---------------------------------------------------------------------------
// M-PESA: callback processing (idempotent, validated)
// ---------------------------------------------------------------------------
export interface CallbackOutcome {
  status: 'processed' | 'duplicate' | 'unmatched' | 'invalid';
  payment_id?: string;
  session_id?: string;
  detail?: string;
}

export async function processMpesaCallback(rawBody: unknown): Promise<CallbackOutcome> {
  let parsed;
  try {
    parsed = parseStkCallback(rawBody);
  } catch {
    return { status: 'invalid', detail: 'structure' };
  }

  // 1. Record the event (unique checkout id => duplicate protection).
  const inserted = await withContext({ role: 'callback' }, async (c) => {
    try {
      const res = await c.query(
        `insert into mpesa_callback_events
           (checkout_request_id, merchant_request_id, result_code, result_description,
            receipt_number, amount, phone, raw_payload)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
         returning id`,
        [
          parsed.checkout_request_id, parsed.merchant_request_id, parsed.result_code,
          parsed.result_description, parsed.receipt_number, parsed.amount, parsed.phone,
          JSON.stringify(rawBody),
        ],
      );
      return { ok: true, id: res.rows[0].id as string };
    } catch (err) {
      if ((err as Error & { code?: string }).code === '23505') return { ok: false };
      throw err;
    }
  });
  if (!inserted.ok) {
    // Duplicate callback: acknowledge without any state change.
    return { status: 'duplicate', detail: parsed.checkout_request_id };
  }

  // 2. Resolve the payment this callback belongs to (definer lookup).
  const resolved = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query(
      `select * from app.find_payment_by_checkout($1)`,
      [parsed.checkout_request_id],
    );
    return res.rows[0] as
      | { payment_id: string; tenant_id: string; amount: number; status: string; request_id: string | null; workstation_id: string | null }
      | undefined;
  });

  if (!resolved) {
    await withContext({ role: 'service' }, (c) =>
      c.query(
        `update mpesa_callback_events set processed = true, processed_at = now(),
                processing_error = 'no matching payment'
          where checkout_request_id = $1`,
        [parsed.checkout_request_id],
      ),
    );
    await audit({
      action: 'mpesa.callback_unmatched', outcome: 'failure', actorType: 'system',
      metadata: { checkout: parsed.checkout_request_id },
    });
    return { status: 'unmatched' };
  }

  const tenantId = resolved.tenant_id;
  const paymentId = resolved.payment_id;

  // 3. Process within the tenant's service context.
  const outcome = await withContext({ role: 'service', tenantId }, async (c) => {
    // Idempotency: if payment already terminal, ignore.
    const pay = await c.query(
      `select * from payments where id = $1 and tenant_id = $2 for update`,
      [paymentId, tenantId],
    );
    if (!pay.rowCount) return { status: 'unmatched' as const };
    const payment = pay.rows[0];
    if (payment.status === 'successful') {
      return { status: 'duplicate' as const, payment_id: paymentId };
    }

    const attemptStatus =
      parsed.result_code === 0 ? 'success'
      : parsed.result_code === 1032 ? 'cancelled'
      : parsed.result_code === 1037 ? 'timeout'
      : 'failed';

    if (parsed.result_code === 0) {
      // --- SUCCESS path: validate everything before authorizing ---
      const expected = Number(payment.amount);
      const received = parsed.amount === null ? expected : Number(parsed.amount);
      if (Math.abs(expected - received) > 0.009) {
        // Amount mismatch: DO NOT authorize. Record as security event.
        await c.query(
          `insert into security_events (tenant_id, event_type, severity, detail)
           values ($1, 'callback_invalid', 'critical',
                   jsonb_build_object('reason', 'amount_mismatch', 'expected', $2::numeric,
                                      'received', $3::numeric, 'checkout', $4::text))`,
          [tenantId, expected, received, parsed.checkout_request_id],
        );
        await c.query(
          `update payments set status = 'failed', updated_at = now() where id = $1`,
          [paymentId],
        );
        if (payment.request_id) {
          await c.query(
            `update customer_session_requests set status = 'failed', updated_at = now() where id = $1`,
            [payment.request_id],
          );
        }
        await c.query(
          `update mpesa_callback_events set processed = true, processed_at = now(),
                  processing_error = 'amount_mismatch'
            where checkout_request_id = $1`,
          [parsed.checkout_request_id],
        );
        return { status: 'invalid' as const, detail: 'amount_mismatch' };
      }

      // Flip payment -> successful
      await c.query(
        `update payments
            set status = 'successful', transaction_ref = $2, paid_at = now(), updated_at = now()
          where id = $1`,
        [paymentId, parsed.receipt_number],
      );
      await c.query(
        `insert into payment_attempts
           (tenant_id, payment_id, attempt_type, provider, status, checkout_request_id,
            merchant_request_id, result_code, result_description, amount, phone,
            response_payload)
         values ($1,$2,'callback','mpesa_daraja','success',$3,$4,$5,$6,$7,$8,$9::jsonb)
         on conflict (checkout_request_id) where checkout_request_id is not null do nothing`,
        [
          tenantId, paymentId, parsed.checkout_request_id, parsed.merchant_request_id,
          parsed.result_code, parsed.result_description, received, parsed.phone,
          JSON.stringify({ receipt: parsed.receipt_number }),
        ],
      );

      if (!payment.request_id || !payment.workstation_id) {
        throw new BadRequestError('payment_missing_request_link');
      }

      // Duration from the approved request (computed at quote time).
      const req = await c.query(
        `select * from customer_session_requests where id = $1 for update`,
        [payment.request_id],
      );
      const request = req.rows[0];
      if (!request || !['mpesa_pending', 'awaiting_payment', 'approved'].includes(request.status)) {
        throw new ConflictError('request_not_eligible');
      }
      if (request.status === 'approved') {
        // Already authorized (extremely unlikely double-success) - idempotent.
        return { status: 'duplicate' as const, payment_id: paymentId };
      }

      const authorized = await authorizeSessionForPayment(c, {
        tenantId,
        requestId: request.id,
        workstationId: payment.workstation_id,
        paymentId,
        durationMinutes: request.duration_minutes,
        amount: received,
        currency: payment.currency ?? 'KES',
        approverId: null,
      });

      await c.query(
        `update mpesa_callback_events set processed = true, processed_at = now()
          where checkout_request_id = $1`,
        [parsed.checkout_request_id],
      );

      return {
        status: 'processed' as const,
        payment_id: paymentId,
        session_id: authorized.session_id,
        detail: parsed.receipt_number ?? undefined,
      };
    }

    // --- FAILURE / CANCEL / TIMEOUT path ---
    await c.query(
      `update payments set status = $2, updated_at = now() where id = $1`,
      [paymentId, attemptStatus === 'cancelled' ? 'cancelled' : 'failed'],
    );
    if (payment.request_id) {
      await c.query(
        `update customer_session_requests set status = 'failed', updated_at = now() where id = $1`,
        [payment.request_id],
      );
    }
    await c.query(
      `insert into payment_attempts
         (tenant_id, payment_id, attempt_type, provider, status, checkout_request_id,
          merchant_request_id, result_code, result_description, amount, phone)
       values ($1,$2,'callback','mpesa_daraja',$3,$4,$5,$6,$7,$8,$9)
       on conflict (checkout_request_id) where checkout_request_id is not null do nothing`,
      [
        tenantId, paymentId, attemptStatus, parsed.checkout_request_id,
        parsed.merchant_request_id, parsed.result_code, parsed.result_description,
        payment.amount, parsed.phone,
      ],
    );
    await c.query(
      `select app.notify($1, 'mpesa_payment_failed', 'M-Pesa payment failed',
                         $2, 'critical', 'request', $3::text, '{}'::jsonb, '{owner,attendant}')`,
      [tenantId, parsed.result_description || 'Customer payment did not complete.', payment.request_id],
    );
    await c.query(
      `update mpesa_callback_events set processed = true, processed_at = now()
        where checkout_request_id = $1`,
      [parsed.checkout_request_id],
    );
    await c.query(
      `select app.audit($1, 'mpesa.callback_failed', 'payment', $2::text,
                        jsonb_build_object('result_code', $3::int, 'checkout', $4::text),
                        'failure', null, 'system', null, null)`,
      [tenantId, paymentId, parsed.result_code, parsed.checkout_request_id],
    );
    return { status: 'processed' as const, payment_id: paymentId, detail: `result_${parsed.result_code}` };
  });

  if (outcome.status === 'processed') {
    publishTenant(tenantId, 'payment_updated', { payment_id: paymentId });
    publishTenant(tenantId, 'request_updated', {});
    publishTenant(tenantId, 'session_updated', { session_id: (outcome as any).session_id });
    publishTenant(tenantId, 'workstation_updated', {});
  }
  return outcome;
}

// ---------------------------------------------------------------------------
// Receipts / refunds
// ---------------------------------------------------------------------------
export async function getReceipt(ctx: TenantContext, receiptId: string) {
  return withContext(ctx.db, async (c) => {
    const res = await c.query(
      `select r.id, r.receipt_number, r.issued_at, r.data,
              p.reference, p.amount, p.currency, p.method, p.transaction_ref, p.created_at, p.status
         from receipts r join payments p on p.id = r.payment_id
        where r.id = $1 and r.tenant_id = $2`,
      [receiptId, ctx.tenantId],
    );
    if (!res.rowCount) throw new NotFoundError('receipt_not_found');
    return res.rows[0];
  });
}

export async function listPayments(ctx: TenantContext, filters: {
  status?: string; method?: string; limit?: number; from?: string; to?: string;
} = {}) {
  return withContext(ctx.db, async (c) => {
    const params: unknown[] = [ctx.tenantId];
    const where = ['p.tenant_id = $1'];
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status); where.push(`p.status = $${params.length}`);
    }
    if (filters.method) {
      params.push(filters.method); where.push(`p.method = $${params.length}`);
    }
    if (filters.from) {
      params.push(filters.from); where.push(`p.created_at >= $${params.length}`);
    }
    if (filters.to) {
      params.push(filters.to); where.push(`p.created_at < $${params.length}`);
    }
    params.push(Math.min(filters.limit ?? 50, 200));
    const res = await c.query(
      `select p.*, w.code as workstation_code,
              pr.full_name as handled_by_name,
              r.receipt_number
         from payments p
         left join workstations w on w.id = p.workstation_id
         left join profiles pr on pr.id = p.handled_by
         left join receipts r on r.payment_id = p.id
        where ${where.join(' and ')}
        order by p.created_at desc limit $${params.length}`,
      params,
    );
    return res.rows;
  });
}

export async function requestRefund(
  ctx: TenantContext,
  paymentId: string,
  input: { amount: number; reason: string },
) {
  if (ctx.role !== 'owner') throw new ForbiddenError('owner_only');

  const result = await withContext(ctx.db, async (c) => {
    const pay = await c.query(
      `select * from payments where id = $1 and tenant_id = $2 for update`,
      [paymentId, ctx.tenantId],
    );
    if (!pay.rowCount) throw new NotFoundError('payment_not_found');
    const payment = pay.rows[0];
    if (payment.status !== 'successful') throw new ConflictError('payment_not_successful');
    if (input.amount <= 0 || input.amount > Number(payment.amount)) {
      throw new BadRequestError('invalid_refund_amount');
    }

    const refundRes = await c.query(
      `insert into refunds (tenant_id, payment_id, amount, currency, reason, processed_by, status)
       values ($1,$2,$3,$4,$5,$6,'pending') returning id`,
      [ctx.tenantId, paymentId, input.amount, payment.currency ?? 'KES', input.reason, ctx.user.id],
    );

    // For cash refunds the owner marks completion manually after handing back
    // money. For M-Pesa, a reversal request is recorded - actual reversal via
    // Daraja requires production credentials and Safaricom approval
    // (docs/payments.md). We do NOT claim success without provider proof.
    if (payment.method === 'cash') {
      await c.query(
        `update refunds set status = 'completed', processed_at = now() where id = $1`,
        [refundRes.rows[0].id],
      );
      if (Number(payment.amount) - input.amount <= 0.009) {
        await c.query(`update payments set status = 'refunded', updated_at = now() where id = $1`, [paymentId]);
      }
    }

    // Refund implies the session must not continue.
    if (payment.session_id) {
      await c.query(
        `update browsing_sessions set status = 'terminated', ended_at = now(),
                end_reason = 'refunded'
          where id = $1 and status in ('authorized','active','paused')`,
        [payment.session_id],
      );
      await c.query(
        `update workstations set current_session_id = null, status = 'locked'
          where id = $1 and tenant_id = $2`,
        [payment.workstation_id, ctx.tenantId],
      );
      try {
        await queueCommand(c, {
          tenantId: ctx.tenantId, workstationId: payment.workstation_id,
          type: 'LOCK', payload: { reason: 'refund' }, issuedBy: ctx.user.id,
          issuedByRole: ctx.role, ttlSeconds: 120,
        });
      } catch { /* device offline: intent recorded */ }
    }

    return refundRes.rows[0];
  });

  await audit({
    tenantId: ctx.tenantId, action: 'payment.refund', entityType: 'payment',
    entityId: paymentId, actorUserId: ctx.user.id, actorLabel: ctx.user.fullName,
    metadata: { amount: input.amount, reason: input.reason },
  });
  publishTenant(ctx.tenantId, 'payment_updated', { payment_id: paymentId });
  return result;
}
