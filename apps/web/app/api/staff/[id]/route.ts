import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { updateStaffSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { updateStaff, staffActivity } from '@services/staff-service';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ id: string }> };

export const PATCH = handler(async (req: NextRequest, ctx: P) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  const input = validateBody(updateStaffSchema, await req.json());
  return json(await updateStaff(t, id, input));
});

export const GET = handler(async (req: NextRequest, ctx: P) => {
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  // id here is a user_id for activity lookup
  return json({ items: await staffActivity(t, id) });
});
