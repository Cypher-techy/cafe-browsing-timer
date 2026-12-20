import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { z } from 'zod';
import { requireTenant } from '@lib/auth';
import { requestRefund } from '@services/payment-service';

export const dynamic = 'force-dynamic';

const schema = z.object({
  amount: z.number().min(0.01).max(1_000_000),
  reason: z.string().min(3).max(300),
});

export const POST = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  assertOrigin(req);
  const { id } = await ctx.params;
  const t = await requireTenant(req); // owner-only enforced in service
  const input = validateBody(schema, await req.json());
  return json(await requestRefund(t, id, input));
});
