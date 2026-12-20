import { NextRequest } from 'next/server';
import { handler, json, assertOrigin } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { revokeDevice } from '@services/workstation-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  await revokeDevice(t, id);
  return json({ ok: true });
});
