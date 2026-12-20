import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requirePlatformAdmin } from '@lib/auth';
import { platformOverview } from '@services/admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  await requirePlatformAdmin(req);
  return json(await platformOverview());
});
