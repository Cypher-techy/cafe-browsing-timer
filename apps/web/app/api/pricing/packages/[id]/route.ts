import { NextRequest } from 'next/server';
import { handler, json, assertOrigin } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { deletePackage } from '@services/pricing-admin-service';

export const dynamic = 'force-dynamic';

export const DELETE = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  return json(await deletePackage(t, id));
});
