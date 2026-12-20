import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { inviteStaffSchema } from '@cyberdeck/validation';
import { requireOwner } from '@lib/auth';
import { inviteAttendant } from '@services/auth-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireOwner(req);
  const input = validateBody(inviteStaffSchema, await req.json());
  const result = await inviteAttendant(ctx.tenantId, ctx.user, {
    email: input.email,
    full_name: input.full_name,
    permissions: input.permissions,
  });
  // The invitation token is returned ONCE for the owner to share manually
  // (email delivery requires SMTP configuration - docs/deployment.md).
  return json(result);
});
