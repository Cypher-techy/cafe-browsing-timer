import { NextRequest, NextResponse } from 'next/server';
import { handler, assertOrigin } from '@lib/api';
import { clearAuthCookies, getSession } from '@lib/auth';
import { audit } from '@lib/audit';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const user = await getSession(req);
  if (user) {
    await audit({ action: 'auth.logout', actorUserId: user.id, actorLabel: user.fullName, req });
  }
  const res = NextResponse.json({ ok: true });
  clearAuthCookies(res);
  return res;
});
