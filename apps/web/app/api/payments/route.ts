import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { listPayments } from '@services/payment-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req, { permission: 'view_transactions' });
  const sp = new URL(req.url).searchParams;
  const items = await listPayments(ctx, {
    status: sp.get('status') ?? undefined,
    method: sp.get('method') ?? undefined,
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    limit: parseInt(sp.get('limit') ?? '50', 10),
  });
  return json({ items });
});
