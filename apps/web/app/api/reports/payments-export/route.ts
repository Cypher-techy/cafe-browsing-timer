import { NextRequest } from 'next/server';
import { handler } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { paymentsCsv } from '@services/report-service';

export const dynamic = 'force-dynamic';

/** CSV export of raw payment transactions (opens in Excel). */
export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req, { permission: 'view_reports' });
  const sp = new URL(req.url).searchParams;
  const csv = await paymentsCsv(ctx, {
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    method: sp.get('method') ?? undefined,
    status: sp.get('status') ?? undefined,
  });
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="payments-${Date.now()}.csv"`,
    },
  });
});
