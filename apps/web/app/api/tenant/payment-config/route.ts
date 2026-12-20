import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { mpesaConfigSchema } from '@cyberdeck/validation';
import { requireTenant } from '@lib/auth';
import { getMpesaConfig, saveMpesaConfig } from '@services/pricing-admin-service';

export const dynamic = 'force-dynamic';

/** GET returns ONLY masked configuration - secrets never leave the server. */
export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  return json({ mpesa: await getMpesaConfig(ctx) });
});

export const PUT = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req); // owner check inside service
  const input = validateBody(mpesaConfigSchema, await req.json());
  await saveMpesaConfig(ctx, input);
  return json({ mpesa: await getMpesaConfig(ctx) });
});
