import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { getWorkstationEvents } from '@services/workstation-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const t = await requireTenant(req, { permission: 'view_workstations' });
  const limit = parseInt(new URL(req.url).searchParams.get('limit') ?? '50', 10);
  return json({ items: await getWorkstationEvents(t, id, limit) });
});
