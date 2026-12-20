import { NextRequest } from 'next/server';
import { handler, json, assertOrigin } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { getWorkstation, deleteWorkstation } from '@services/workstation-service';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ id: string }> };

export const GET = handler(async (req: NextRequest, ctx: P) => {
  const { id } = await ctx.params;
  const t = await requireTenant(req, { permission: 'view_workstations' });
  return json(await getWorkstation(t, id));
});

export const DELETE = handler(async (req: NextRequest, ctx: P) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  await deleteWorkstation(t, id);
  return json({ ok: true });
});
