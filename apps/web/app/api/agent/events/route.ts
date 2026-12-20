import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit } from '@lib/api';
import { z } from 'zod';
import { authenticateDevice, recordAgentEvents } from '@services/agent-service';

export const dynamic = 'force-dynamic';

const schema = z.object({
  events: z.array(z.object({
    event_type: z.string().max(64),
    severity: z.enum(['info', 'warning', 'critical']).optional(),
    message: z.string().max(500),
    payload: z.record(z.unknown()).optional(),
    occurred_at: z.string().max(40).optional(),
  })).max(50),
});

/** Offline event buffer flush (agent reconnects and uploads queued events). */
export const POST = handler(async (req: NextRequest) => {
  limit(req, 'agent-events', 60, 1);
  const publicId = req.headers.get('x-device-id') ?? '';
  const secret = req.headers.get('x-device-secret') ?? '';
  const auth = await authenticateDevice(publicId, secret);
  if (!auth) return json({ status: 'reauth_required' }, 401);

  const input = validateBody(schema, await req.json());
  await recordAgentEvents(auth, input.events as any);
  return json({ ok: true, recorded: input.events.length });
});
