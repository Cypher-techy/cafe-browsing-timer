import { NextRequest } from 'next/server';
import { handler, json, assertOrigin } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { cancelRequest } from '@services/request-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req, { permission: 'register_requests' });
  return json(await cancelRequest(t, id));
});
