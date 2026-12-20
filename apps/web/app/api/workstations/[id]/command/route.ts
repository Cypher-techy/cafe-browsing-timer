import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { workstationCommandSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { issueWorkstationCommand } from '@services/workstation-service';

export const dynamic = 'force-dynamic';

/** Issue LOCK / UNLOCK / maintenance / sync to one workstation. */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  const input = validateBody(workstationCommandSchema, await req.json());
  const result = await issueWorkstationCommand(t, id, input.command);
  return json(result);
});
