import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requirePlatformAdmin } from '@lib/auth';
import { listTenants } from '@services/admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  await requirePlatformAdmin(req);
  const sp = new URL(req.url).searchParams;
  return json({
    items: await listTenants({
      status: sp.get('status') ?? undefined,
      search: sp.get('search') ?? undefined,
    }),
  });
});
