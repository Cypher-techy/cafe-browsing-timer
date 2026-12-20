import { NextRequest } from 'next/server';
import { json, limit } from '@lib/api';
import { processMpesaCallback } from '@services/payment-service';
import { audit } from '@lib/audit';

export const dynamic = 'force-dynamic';

/**
 * Safaricom Daraja STK callback endpoint (public, called by Safaricom).
 * Security: structural validation, unique checkout id (idempotency), amount
 * verification, tenant payment config resolution. A callback is the ONLY
 * thing that can authorize an M-Pesa session.
 *
 * Always answers 200 to Safaricom for handled cases (retries are safe due
 * to idempotency); invalid structures are recorded as security events.
 */
export const POST = handlerish();

function handlerish() {
  return async (req: NextRequest): Promise<Response> => {
    limit(req, 'mpesa-callback', 300, 5);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      await audit({
        action: 'mpesa.callback_malformed', outcome: 'failure', actorType: 'system',
        metadata: { reason: 'invalid_json' },
      });
      return json({ ResultCode: 1, ResultDesc: 'Invalid payload' }, 400);
    }

    try {
      const outcome = await processMpesaCallback(body);
      if (outcome.status === 'invalid') {
        await audit({
          action: 'mpesa.callback_invalid', outcome: 'failure', actorType: 'system',
          metadata: { detail: outcome.detail ?? null },
        });
        // Acknowledge so Safaricom stops retrying garbage; we processed it
        // (by rejecting it).
        return json({ ResultCode: 0, ResultDesc: 'Accepted (rejected as invalid)' });
      }
      return json({
        ResultCode: 0,
        ResultDesc: 'Success',
        processed: outcome.status,
        payment_id: outcome.payment_id ?? null,
        session_id: outcome.session_id ?? null,
      });
    } catch (err) {
      console.error('[mpesa-callback] error', err);
      // 500 -> Safaricom will retry; idempotency protects us.
      return json({ ResultCode: 1, ResultDesc: 'Temporary failure' }, 500);
    }
  };
}
