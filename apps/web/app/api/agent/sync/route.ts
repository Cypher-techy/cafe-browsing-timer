import { NextRequest } from 'next/server';
import { handler, json, limit } from '@lib/api';
import { authenticateDevice, deviceSyncState } from '@services/agent-service';

export const dynamic = 'force-dynamic';

/**
 * Post-reboot state recovery: returns the workstation's current platform
 * state plus any live session lease so the agent can re-establish enforcement
 * (expired sessions stay locked).
 */
export const GET = handler(async (req: NextRequest) => {
  limit(req, 'agent-sync', 30, 0.5);
  const publicId = req.headers.get('x-device-id') ?? '';
  const secret = req.headers.get('x-device-secret') ?? '';
  const auth = await authenticateDevice(publicId, secret);
  if (!auth) return json({ status: 'reauth_required' }, 401);
  return json(await deviceSyncState(auth));
});
