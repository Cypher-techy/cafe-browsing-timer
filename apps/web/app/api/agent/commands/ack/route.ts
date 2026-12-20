import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit } from '@lib/api';
import { z } from 'zod';
import { authenticateDevice, acknowledgeCommand } from '@services/agent-service';

export const dynamic = 'force-dynamic';

const schema = z.object({
  command_id: z.string().uuid(),
  ok: z.boolean(),
  error: z.string().max(300).optional(),
  payload: z.record(z.unknown()).optional(),
});

export const POST = handler(async (req: NextRequest) => {
  limit(req, 'agent-ack', 120, 2);
  const publicId = req.headers.get('x-device-id') ?? '';
  const secret = req.headers.get('x-device-secret') ?? '';
  const auth = await authenticateDevice(publicId, secret);
  if (!auth) return json({ status: 'reauth_required' }, 401);

  const input = validateBody(schema, await req.json());
  const result = await acknowledgeCommand(auth, input);
  return json(result);
});
