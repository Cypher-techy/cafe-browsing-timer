import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { rejectRequestSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { rejectRequest } from '@services/request-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req, { permission: 'approve_cash' });
  const body = await req.json().catch(() => ({}));
  const input = validateBody(rejectRequestSchema, body);
  return json(await rejectRequest(t, id, input.reason));
});
