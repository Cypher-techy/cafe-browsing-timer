import { NextRequest } from 'next/server';
import { handler, json, limit } from '@lib/api';
import { authenticateDevice, processHeartbeat, recordAgentEvents } from '@services/agent-service';
import { z } from 'zod';
import { validateBody } from '@lib/api';

export const dynamic = 'force-dynamic';

const schema = z.object({
  agent_version: z.string().min(1).max(40),
  operating_system: z.string().min(1).max(40),
  os_version: z.string().max(80).optional(),
  hostname: z.string().max(120).optional(),
  health: z.record(z.unknown()).optional(),
  local_state: z.enum(['locked', 'unlocked', 'session']),
  session_id: z.string().uuid().nullish(),
  session_status: z.string().max(30).nullish(),
  remaining_seconds: z.number().int().nullish(),
  queued_events: z.array(z.record(z.unknown())).optional(),
});

async function deviceAuth(req: NextRequest) {
  const publicId = req.headers.get('x-device-id') ?? '';
  const secret = req.headers.get('x-device-secret') ?? '';
  const auth = await authenticateDevice(publicId, secret);
  if (!auth) return null;
  return auth;
}

export const POST = handler(async (req: NextRequest) => {
  limit(req, 'agent-heartbeat', 120, 2);
  const auth = await deviceAuth(req);
  if (!auth) return json({ status: 'reauth_required' }, 401);

  const input = validateBody(schema, await req.json());
  const result = await processHeartbeat(auth, {
    ...input,
    queued_events: undefined,
    remote_address:
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      req.headers.get('x-real-ip') ?? undefined,
  } as any);

  if (Array.isArray(input.queued_events) && input.queued_events.length) {
    await recordAgentEvents(auth, input.queued_events as any);
  }
  return json(result);
});
