import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { changePasswordSchema } from '@cyberdeck/validation';
import { requireSession } from '@lib/auth';
import { changePassword } from '@services/auth-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const user = await requireSession(req);
  const input = validateBody(changePasswordSchema, await req.json());
  await changePassword(user.id, input.current_password, input.new_password);
  return json({ ok: true });
});
