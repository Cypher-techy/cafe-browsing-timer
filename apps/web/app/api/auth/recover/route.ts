import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit, assertOrigin } from '@lib/api';
import { recoverSchema } from '@cyberdeck/validation';
import { requestPasswordReset } from '@services/auth-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  limit(req, 'auth-recover', 5, 0.02);
  const input = validateBody(recoverSchema, await req.json());
  const result = await requestPasswordReset(input.email);
  // Always the same response shape (no account enumeration).
  return json({
    ok: true,
    // Development convenience: token echoed only when NODE_ENV != production
    // and an account exists. Production requires SMTP delivery (docs/deployment.md).
    dev_token: result.token ?? null,
  });
});
