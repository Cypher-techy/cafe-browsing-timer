import { NextRequest } from 'next/server';
import { handler, json, limit } from '@lib/api';
import { authenticateDevice, claimCommands } from '@services/agent-service';

export const dynamic = 'force-dynamic';

/**
 * Long-poll-lite: agents call this every few seconds (or after heartbeat).
 * Returns queued commands and marks them 'delivered'. Execution results come
 * back through /api/agent/commands/ack.
 */
export const GET = handler(async (req: NextRequest) => {
  limit(req, 'agent-commands', 60, 1);
  const publicId = req.headers.get('x-device-id') ?? '';
  const secret = req.headers.get('x-device-secret') ?? '';
  const auth = await authenticateDevice(publicId, secret);
  if (!auth) return json({ status: 'reauth_required', commands: [] }, 401);

  const limitParam = parseInt(new URL(req.url).searchParams.get('limit') ?? '20', 10);
  const commands = await claimCommands(auth, Math.min(Math.max(limitParam, 1), 50));
  return json({ status: 'ok', commands, server_time: new Date().toISOString() });
});
