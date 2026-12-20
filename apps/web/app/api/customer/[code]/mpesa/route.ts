import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit, assertOrigin } from '@lib/api';
import { mpesaStkSchema } from '@cyberdeck/validation';
import { resolvePublicWorkstation } from '@services/request-service';
import { initiateMpesaPayment } from '@services/payment-service';
import { MpesaError } from '@lib/mpesa';

export const dynamic = 'force-dynamic';

/**
 * Initiate an M-Pesa STK push for an existing request.
 * A successful response means ONLY that the push was delivered to the phone.
 * The session activates when the verified callback arrives.
 */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ code: string }> }) => {
  assertOrigin(req);
  limit(req, 'kiosk-mpesa', 10, 0.1);
  const { code } = await ctx.params;
  const ws = await resolvePublicWorkstation(code);
  if (!ws) return json({ error: 'workstation_not_found' }, 404);

  const input = validateBody(mpesaStkSchema, await req.json());
  try {
    const result = await initiateMpesaPayment(ws.tenant_id, input.request_id, input.phone);
    return json({ ok: true, ...result, note: 'awaiting_verified_callback' });
  } catch (err) {
    if (err instanceof MpesaError) {
      return json({ error: err.message, detail: err.detail ?? null }, err.status);
    }
    throw err;
  }
});
