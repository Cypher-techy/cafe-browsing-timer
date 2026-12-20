import { NextRequest } from 'next/server';
import { handler, json, validateBody, limit, clientIp } from '@lib/api';
import { z } from 'zod';
import { registerDevice } from '@services/agent-service';

export const dynamic = 'force-dynamic';

const schema = z.object({
  token: z.string().min(16).max(128),
  hostname: z.string().min(1).max(120),
  operating_system: z.enum(['windows', 'linux', 'macos', 'other']),
  os_version: z.string().max(80).optional(),
  agent_version: z.string().min(1).max(40),
});

/** Agent registration: exchanges one-time claim token for device credentials. */
export const POST = handler(async (req: NextRequest) => {
  limit(req, 'agent-register', 10, 0.05);
  const input = validateBody(schema, await req.json());
  const result = await registerDevice({ ...input, ip: clientIp(req) });
  // device_secret + lease_key are returned exactly ONCE here.
  return json(result, 201);
});
