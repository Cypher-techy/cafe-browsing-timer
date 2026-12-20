/**
 * Demo seed: creates a complete, realistic tenant so the product can be
 * evaluated immediately after `npm run seed:demo`.
 *
 * Everything here goes through the SAME service layer the API uses - real
 * registrations, real pricing, real device protocol, real payments approval.
 * Idempotent: running twice keeps the existing demo tenant.
 *
 * Credentials printed at the end (demo only - change them in production).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(ROOT);

import { registerTenant, inviteAttendant, acceptInvitation, findUserByEmail, login } from '../apps/web/services/auth-service';
import { registerWorkstation, createRegistrationToken } from '../apps/web/services/workstation-service';
import { registerDevice, authenticateDevice, processHeartbeat, claimCommands, acknowledgeCommand } from '../apps/web/services/agent-service';
import { resolvePublicWorkstation, createCustomerRequest } from '../apps/web/services/request-service';
import { approveCash } from '../apps/web/services/payment-service';
import type { TenantContext } from '../apps/web/lib/auth';

const OWNER_EMAIL = 'owner@demo.cyberdeck.dev';
const STAFF_EMAIL = 'attendant@demo.cyberdeck.dev';
const PASSWORD = 'DemoPass123!';

function ownerContext(tenantId: string, userId: string, fullName: string): TenantContext {
  return {
    user: { id: userId, fullName, email: OWNER_EMAIL } as any,
    tenantId,
    role: 'owner',
    permissions: {},
    db: { userId, tenantId, role: 'owner' },
  };
}

async function main() {
  const existing = await findUserByEmail(OWNER_EMAIL);
  if (existing) {
    console.log('[seed] demo tenant already exists - nothing to do.');
    console.log(`[seed]   owner:      ${OWNER_EMAIL} / ${PASSWORD}`);
    console.log(`[seed]   attendant:  ${STAFF_EMAIL} / ${PASSWORD}`);
    return;
  }

  // 1. Tenant + owner -------------------------------------------------------
  const reg = await registerTenant({
    business_name: 'Demo Cyber Cafe',
    owner_name: 'Demo Owner',
    email: OWNER_EMAIL,
    password: PASSWORD,
    location: 'Demo Street, Your City',
    phone: '0700000000',
  });
  const ctx = ownerContext(reg.tenant_id, reg.user_id, 'Demo Owner');
  console.log('[seed] tenant + owner created');

  // 2. Attendant (invite + accept - the real flow) --------------------------
  const invite = await inviteAttendant(reg.tenant_id, { id: reg.user_id, fullName: 'Demo Owner' }, {
    email: STAFF_EMAIL, full_name: 'Demo Attendant',
  });
  await acceptInvitation({ token: invite.token, full_name: 'Demo Attendant', password: PASSWORD });
  console.log('[seed] attendant invited + accepted');

  // 3. Workstations + devices (real HMAC device protocol) -------------------
  const stations = [
    { code: 'DEMO01', name: 'Front Row 1', state: 'locked' as const, hb: true },
    { code: 'DEMO02', name: 'Front Row 2', state: 'unlocked' as const, hb: true },
    { code: 'DEMO03', name: 'Back Row 1', state: 'locked' as const, hb: true },
    { code: 'DEMO04', name: 'Back Row 2', state: 'locked' as const, hb: true },
    { code: 'DEMO05', name: 'Gaming Corner', state: 'unlocked' as const, hb: false }, // no agent running
  ];
  const devices: Record<string, { id: string; secret: string }> = {};
  for (const s of stations) {
    const ws = await registerWorkstation(ctx, {
      code: s.code, name: s.name, operating_system: 'windows',
      location_label: 'Demo floor',
    });
    const tok = await createRegistrationToken(ctx, ws.id);
    const dev = await registerDevice({
      token: tok.token, hostname: s.code.toLowerCase(), operating_system: 'windows',
      agent_version: '1.0.0-demo', ip: '127.0.0.1',
    });
    devices[s.code] = { id: dev.device_public_id, secret: dev.device_secret };
    if (s.hb) {
      const auth = await authenticateDevice(dev.device_public_id, dev.device_secret);
      await processHeartbeat(auth!, {
        agent_version: '1.0.0-demo', operating_system: 'windows',
        hostname: s.code.toLowerCase(), local_state: s.state,
      });
    }
  }
  console.log(`[seed] ${stations.length} workstations + devices registered (${stations.filter((s) => s.hb).length} heartbeating)`);

  // 4. One live, paid browsing session (real cash approval) -----------------
  const pub = await resolvePublicWorkstation('DEMO01');
  if (pub) {
    const req = await createCustomerRequest(pub, { duration_minutes: 60, payment_method: 'cash' });
    const approved = await approveCash(ctx, { requestId: req.id, actualAmount: Number(req.quoted_amount) });
    // Agent acknowledges START_SESSION -> workstation becomes occupied
    const auth = await authenticateDevice(devices.DEMO01.id, devices.DEMO01.secret);
    const cmds = await claimCommands(auth!, 10);
    const start = cmds.find((c: any) => c.command_type === 'START_SESSION');
    if (start) await acknowledgeCommand(auth!, { command_id: start.id, ok: true });
    console.log(`[seed] live session on DEMO01 (receipt ${approved.receipt_number})`);
  }

  console.log('');
  console.log('[seed] ==================================================');
  console.log('[seed]  Demo tenant ready. Sign in at /login with:');
  console.log(`[seed]    owner:      ${OWNER_EMAIL} / ${PASSWORD}`);
  console.log(`[seed]    attendant:  ${STAFF_EMAIL} / ${PASSWORD}`);
  console.log('[seed]  Customer kiosk screens: /ws/DEMO01 ... /ws/DEMO05');
  console.log('[seed] ==================================================');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[seed] failed:', err?.message ?? err);
    process.exit(1);
  });
