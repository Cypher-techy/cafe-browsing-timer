import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { getReceipt } from '@services/payment-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const t = await requireTenant(req, { permission: 'print_receipts' });
  return json(await getReceipt(t, id));
});
