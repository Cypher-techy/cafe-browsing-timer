import { NextRequest } from 'next/server';
import { handler, json, assertOrigin } from '@lib/api';
import { requireTenant } from '@lib/auth';
import { createRegistrationToken } from '@services/workstation-service';

export const dynamic = 'force-dynamic';

/**
 * Issue a one-time device claim token (shown once) for agent installation:
 *   cyberdeck-agent register --token <token> --server <url>
 */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  if (t.role !== 'owner') return json({ error: 'owner_only' }, 403);
  const result = await createRegistrationToken(t, id);
  return json(result);
});
