import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { businessSettingsSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { getBusinessSettings, updateBusinessSettings } from '@services/admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  return json(await getBusinessSettings(ctx));
});

export const PUT = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  const input = validateBody(businessSettingsSchema, await req.json());
  return json(await updateBusinessSettings(ctx, input as Record<string, unknown>));
});
