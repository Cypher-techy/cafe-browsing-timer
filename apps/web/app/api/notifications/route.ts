import { NextRequest } from 'next/server';
import { handler, json } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { listNotifications, markRead, markAllRead, getPreferences, updatePreferences } from '@services/notification-service';
import { z } from 'zod';
import { validateBody, assertOrigin } from '@lib/api';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  const sp = new URL(req.url).searchParams;
  if (sp.get('preferences') === '1') {
    return json({ preferences: await getPreferences(ctx) });
  }
  return json(await listNotifications(ctx, {
    unread_only: sp.get('unread') === '1',
    limit: parseInt(sp.get('limit') ?? '50', 10),
  }));
});

const prefSchema = z.object({ preferences: z.record(z.boolean()) });

/** POST with { notification_id } marks read; { all: true } marks all;
 *  { preferences: {...} } updates preferences. */
export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  const body = await req.json();
  if (body?.all === true) return json(await markAllRead(ctx));
  if (body?.preferences) {
    const input = validateBody(prefSchema, body);
    return json({ preferences: await updatePreferences(ctx, input.preferences) });
  }
  const id = z.string().uuid().parse(body?.notification_id);
  return json(await markRead(ctx, id));
});
