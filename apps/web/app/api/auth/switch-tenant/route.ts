import { NextRequest, NextResponse } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { z } from 'zod';
import { requireSession, getMemberships, setAuthCookies, issueSession } from '@lib/auth';

export const dynamic = 'force-dynamic';

const schema = z.object({ tenant_id: z.string().uuid() });

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const user = await requireSession(req);
  const { tenant_id } = validateBody(schema, await req.json());
  const memberships = await getMemberships(user.id);
  if (!memberships.some((m) => m.tenant_id === tenant_id)) {
    return json({ error: 'not_a_member_of_tenant' }, 403);
  }
  const res = NextResponse.json({ ok: true, tenant_id });
  // Refresh session cookie + bind tenant selection.
  setAuthCookies(res, issueSession(user.id), tenant_id);
  return res;
});
