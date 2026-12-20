import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit, assertOrigin } from '@lib/api';
import { createRequestSchema } from '@cyberdeck/validation';
import { resolvePublicWorkstation, createCustomerRequest } from '@services/request-service';

export const dynamic = 'force-dynamic';

/** Kiosk creates a browsing request (cash -> awaiting attendant, mpesa -> STK). */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ code: string }> }) => {
  assertOrigin(req);
  limit(req, 'kiosk-request', 20, 0.2);
  const { code } = await ctx.params;
  const ws = await resolvePublicWorkstation(code);
  if (!ws) return json({ error: 'workstation_not_found' }, 404);

  const input = validateBody(createRequestSchema, await req.json());
  const request = await createCustomerRequest(ws, input);
  return json({
    request_id: request.id,
    request_code: request.request_code,
    status: request.status,
    duration_minutes: request.duration_minutes,
    quoted_amount: request.quoted_amount,
    currency: request.currency,
    payment_method: request.payment_method,
    expires_at: request.expires_at,
  }, 201);
});
