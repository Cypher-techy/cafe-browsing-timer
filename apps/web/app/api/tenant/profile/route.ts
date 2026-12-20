import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { businessProfileSchema } from '@cyberdeck/validation';
import { requireTenant, requirePermission } from '@lib/auth';
import { getBusinessProfile, updateBusinessProfile } from '@services/admin-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req);
  return json(await getBusinessProfile(ctx));
});

export const PUT = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  // Owners only: identity changes are owner-level (attendants can't rebrand).
  if (ctx.role !== 'owner') return json({ error: 'owner_only' }, 403);
  const input = validateBody(businessProfileSchema, await req.json());
  return json(await updateBusinessProfile(ctx, input as Record<string, unknown>));
});
