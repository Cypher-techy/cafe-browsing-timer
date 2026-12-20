import { NextRequest, NextResponse } from 'next/server';
import { handler, validateBody, limit, assertOrigin, clientIp } from '@lib/api';
import { registerTenantSchema } from '@cyberdeck/validation';
import { registerTenant } from '@services/auth-service';
import { issueSession, setAuthCookies } from '@lib/auth';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  limit(req, 'auth-register', 10, 0.05);
  const input = validateBody(registerTenantSchema, await req.json());
  const result = await registerTenant(input, clientIp(req));

  const token = issueSession(result.user_id);
  const res = NextResponse.json({
    tenant_id: result.tenant_id,
    slug: result.slug,
    user_id: result.user_id,
  });
  setAuthCookies(res, token, result.tenant_id);
  return res;
});
