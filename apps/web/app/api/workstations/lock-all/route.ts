import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { lockAllSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { lockAllWorkstations } from '@services/workstation-service';

export const dynamic = 'force-dynamic';

/** Emergency lock-all. Requires confirm:true (UI double-confirms). */
export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  const input = validateBody(lockAllSchema, await req.json());
  const result = await lockAllWorkstations(ctx);
  return json(result);
});
