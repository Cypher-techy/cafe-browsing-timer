import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { platformSettingSchema } from '@cyberdeck/validation';
import { requirePlatformAdmin } from '@lib/auth';
import { getPlatformSettings, updatePlatformSetting } from '@services/admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  await requirePlatformAdmin(req);
  return json({ items: await getPlatformSettings() });
});

export const PUT = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const admin = await requirePlatformAdmin(req);
  const input = validateBody(platformSettingSchema, await req.json());
  return json(await updatePlatformSetting(admin, input.key, input.value));
});
