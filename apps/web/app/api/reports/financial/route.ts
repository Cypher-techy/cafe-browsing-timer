import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { financialReport, financialCsv } from '@services/report-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req, { permission: 'view_reports' });
  const sp = new URL(req.url).searchParams;
  const range = {
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    method: sp.get('method') ?? undefined,
  };
  if (sp.get('format') === 'csv') {
    const csv = await financialCsv(ctx, range);
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="financial-report-${Date.now()}.csv"`,
      },
    });
  }
  return json(await financialReport(ctx, range));
});
