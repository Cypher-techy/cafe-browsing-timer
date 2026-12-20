import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { pricingPackageSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { createPackage, getPricing } from '@services/pricing-admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  const data = await getPricing(ctx);
  return json({ items: data.packages });
});

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  const input = validateBody(pricingPackageSchema, await req.json());
  return json(await createPackage(ctx, input), 201);
});
