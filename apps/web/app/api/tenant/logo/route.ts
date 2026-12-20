import { NextRequest } from 'next/server';
import { handler, json, assertOrigin, clientIp } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { saveBusinessLogo, getBusinessLogo } from '@services/admin-service';

export const dynamic = 'force-dynamic';

/**
 * POST: upload business logo (owner). Body: multipart/form-data with `logo`.
 * GET  : fetch own tenant's logo (authenticated).
 * Public rendering of the logo uses /api/public/branding/[tenantId].
 */
export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  if (ctx.role !== 'owner') return json({ error: 'owner_only' }, 403);

  const form = await req.formData();
  const file = form.get('logo');
  if (!(file instanceof File)) return json({ error: 'logo_required' }, 422);
  if (file.size > 2 * 1024 * 1024) return json({ error: 'logo_too_large' }, 422);
  const buf = Buffer.from(await file.arrayBuffer());
  await saveBusinessLogo(ctx, buf, file.type);
  return json({ ok: true, bytes: buf.length });
});

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  const logo = await getBusinessLogo(ctx.tenantId);
  if (!logo) return json({ logo: null });
  return new Response(new Uint8Array(logo.buf), {
    headers: {
      'content-type': logo.mime,
      'cache-control': 'private, max-age=300',
    },
  });
});
