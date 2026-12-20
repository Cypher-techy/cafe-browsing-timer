import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit, assertOrigin } from '@lib/api';
import { resetPasswordSchema } from '@cyberdeck/validation';
import { resetPassword } from '@services/auth-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  limit(req, 'auth-reset', 5, 0.02);
  const input = validateBody(resetPasswordSchema, await req.json());
  await resetPassword(input.token, input.password);
  return json({ ok: true });
});
