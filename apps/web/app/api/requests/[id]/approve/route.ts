import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { approveCashSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { approveCash } from '@services/payment-service';

export const dynamic = 'force-dynamic';

/**
 * CASH APPROVAL: owner/authorized attendant enters the ACTUAL amount
 * received; the server computes the permitted duration, records payment,
 * authorizes the session, issues the lease, queues the unlock and generates
 * the receipt - one transaction. Duplicate approvals are rejected.
 */
export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req);
  const input = validateBody(approveCashSchema, await req.json());
  const result = await approveCash(t, { requestId: id, actualAmount: input.actual_amount });
  return json(result);
});
