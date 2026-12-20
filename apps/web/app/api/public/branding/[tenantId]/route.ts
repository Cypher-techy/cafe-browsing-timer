import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { withContext } from '@lib/db';

export const dynamic = 'force-dynamic';

/**
 * Public tenant branding (logo) for customer-facing screens and receipts.
 * Only branding fields are exposed - never operational or financial data.
 */
export const GET = handler(async (_req: NextRequest, ctx: { params: Promise<{ tenantId: string }> }) => {
  const { tenantId } = await ctx.params;
  const rows = await withContext({ role: 'service' }, (c) =>
    c.query(
      `select logo, logo_mime, business_name from business_profiles where tenant_id = $1`,
      [tenantId],
    ),
  );
  const r = rows.rows[0];
  if (!r?.logo) return json({ logo: null }, 404);
  return new Response(new Uint8Array(r.logo as Buffer), {
    headers: {
      'content-type': (r.logo_mime as string) ?? 'image/png',
      'cache-control': 'public, max-age=600',
    },
  });
});
