import { NextRequest } from 'next/server';
import { handler, json, limit } from '@lib/api';
import { resolvePublicWorkstation, getRequestStatus } from '@services/request-service';

export const dynamic = 'force-dynamic';

/** Kiosk polls request/session status (drives payment-pending -> countdown). */
export const GET = handler(async (req: NextRequest, ctx: { params: Promise<{ code: string; id: string }> }) => {
  limit(req, 'kiosk-status', 120, 2);
  const { code, id } = await ctx.params;
  const ws = await resolvePublicWorkstation(code);
  if (!ws) return json({ error: 'workstation_not_found' }, 404);
  return json(await getRequestStatus(ws, id));
});
