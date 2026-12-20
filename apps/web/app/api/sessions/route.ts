import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { listSessions } from '@services/session-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req, { permission: 'view_workstations' });
  const sp = new URL(req.url).searchParams;
  const items = await listSessions(ctx, {
    status: sp.get('status') ?? undefined,
    limit: parseInt(sp.get('limit') ?? '50', 10),
  });
  return json({ items });
});
