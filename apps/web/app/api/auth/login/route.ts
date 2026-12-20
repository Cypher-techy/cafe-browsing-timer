import { NextRequest, NextResponse } from 'next/server';
import { handler, json, validateBody, limit, assertOrigin, clientIp } from '@lib/api';
import { loginSchema } from '@cyberdeck/validation';
import { login } from '@services/auth-service';
import { issueSession, setAuthCookies } from '@lib/auth';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  limit(req, 'auth-login', 8, 0.03); // brute-force damping
  const input = validateBody(loginSchema, await req.json());
  const result = await login(input.email, input.password, clientIp(req));

  const token = issueSession(result.user_id);
  const defaultTenant = result.memberships.find((m) => m.role === 'owner')?.tenant_id
    ?? result.memberships[0]?.tenant_id;

  const res = NextResponse.json({
    user: {
      id: result.user_id,
      full_name: result.full_name,
      platform_role: result.platform_role,
    },
    memberships: result.memberships,
    default_tenant: defaultTenant ?? null,
  });
  setAuthCookies(res, token, defaultTenant ?? undefined);
  return res;
});
