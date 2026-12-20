import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { tenantStatusSchema } from '@cyberdeck/validation';
import { requirePlatformAdmin } from '@lib/auth';
import { setTenantStatus } from '@services/admin-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const admin = await requirePlatformAdmin(req);
  const { id } = await ctx.params;
  const input = validateBody(tenantStatusSchema, await req.json());
  return json(await setTenantStatus(admin, id, input));
});
