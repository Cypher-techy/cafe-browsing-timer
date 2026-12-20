import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { extendSessionSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { getSession, extendSession, terminateSession, pauseSession, resumeSession } from '@services/session-service';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ id: string }> };

export const GET = handler(async (req: NextRequest, ctx: P) => {
  const { id } = await ctx.params;
  const t = await requireTenant(req, { permission: 'view_workstations' });
  return json(await getSession(t, id));
});

/**
 * POST action router: { action: 'extend' | 'terminate' | 'pause' | 'resume' }
 */
export const POST = handler(async (req: NextRequest, ctx: P) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  const body = await req.json();
  const action = body?.action as string;

  switch (action) {
    case 'extend': {
      const input = validateBody(extendSessionSchema, body);
      return json(await extendSession(t, id, input));
    }
    case 'terminate':
      return json(await terminateSession(t, id, body?.reason));
    case 'pause':
      return json(await pauseSession(t, id));
    case 'resume':
      return json(await resumeSession(t, id));
    default:
      return json({ error: 'unknown_action' }, 400);
  }
});
