import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit } from '@lib/api';
import { quoteSchema } from '@cyberdeck/validation';
import { resolvePublicWorkstation } from '@services/request-service';
import { quote } from '@services/pricing-service';

export const dynamic = 'force-dynamic';

/** Server-side price quote. The browser amount is display-only. */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ code: string }> }) => {
  limit(req, 'kiosk-quote', 60, 1);
  const { code } = await ctx.params;
  const ws = await resolvePublicWorkstation(code);
  if (!ws) return json({ error: 'workstation_not_found' }, 404);

  const input = validateBody(quoteSchema, await req.json());
  const q = await quote(ws.tenant_id, input);
  if (!q.ok) return json({ ok: false, error: q.error }, 422);
  return json({
    ok: true,
    duration_minutes: q.duration_minutes,
    amount: q.amount,
    currency: q.currency,
    source: q.source,
    package_id: q.package_id ?? null,
  });
});
