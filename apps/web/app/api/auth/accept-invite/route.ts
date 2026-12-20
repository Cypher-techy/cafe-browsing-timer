import { NextRequest, NextResponse } from 'next/server';
import { handler, validateBody, limit, assertOrigin } from '@lib/api';
import { acceptInviteSchema } from '@cyberdeck/validation';
import { acceptInvitation } from '@services/auth-service';
import { issueSession, setAuthCookies } from '@lib/auth';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  limit(req, 'auth-accept-invite', 10, 0.05);
  const input = validateBody(acceptInviteSchema, await req.json());
  const result = await acceptInvitation(input);
  const token = issueSession(result.user_id);
  const res = NextResponse.json({
    tenant_id: result.tenant_id,
    user_id: result.user_id,
  });
  setAuthCookies(res, token, result.tenant_id);
  return res;
});
