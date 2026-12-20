import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { pricingRuleSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { getPricing, updatePricingRule } from '@services/pricing-admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  return json(await getPricing(ctx));
});

export const PUT = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req); // owner-only enforced in service
  const input = validateBody(pricingRuleSchema, await req.json());
  return json(await updatePricingRule(ctx, input as Record<string, unknown>));
});
