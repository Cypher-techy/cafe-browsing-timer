/**
 * End-to-end integration tests against a REAL PostgreSQL database.
 *
 * Covers: tenant registration → attendant invite/accept → device registration
 * (HMAC agent protocol) → heartbeat/online → cash request → server-priced
 * approval → signed lease → command queue → agent claim/ack → session
 * extension → termination → M-Pesa callback idempotency/mismatch → reports
 * and audit.
 *
 * Run: npm run test:integration   (requires `npm run db:start` + migrations)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerTenant, login, inviteAttendant, acceptInvitation } from '../../apps/web/services/auth-service';
import { listStaff, updateStaff } from '../../apps/web/services/staff-service';
import { registerWorkstation, createRegistrationToken, listWorkstations } from '../../apps/web/services/workstation-service';
import { registerDevice, authenticateDevice, processHeartbeat, claimCommands, acknowledgeCommand } from '../../apps/web/services/agent-service';
import { loadPricing, computeDurationFromAmount } from '../../apps/web/services/pricing-service';
import { resolvePublicWorkstation, createCustomerRequest } from '../../apps/web/services/request-service';
import { approveCash, processMpesaCallback, listPayments } from '../../apps/web/services/payment-service';
import { extendSession, terminateSession, listSessions } from '../../apps/web/services/session-service';
import { financialReport, staffReport } from '../../apps/web/services/report-service';
import { withContext } from '../../apps/web/lib/db';
import { getStoredLease } from '../../apps/web/lib/lease';
import type { TenantContext } from '../../apps/web/lib/auth';

const run = process.env.SKIP_DB_TESTS !== '1';
const stamp = Date.now();

let ownerCtx: TenantContext;
let wsId: string;
let wsCode: string;
let deviceId: string;
let deviceSecret: string;
let sessionId: string;
let lease: any;
let mpesaTenantId: string;

function ownerContext(tenantId: string, userId: string, fullName: string): TenantContext {
  return {
    user: { id: userId, fullName, email: `${userId}@test` } as any,
    tenantId,
    role: 'owner',
    permissions: {},
    db: { userId, tenantId, role: 'owner' },
  };
}

/** Fetch the stored lease for the current session (owner-scoped row read). */
async function fetchLease() {
  return withContext(ownerCtx.db, async (c) => {
    const r = await c.query(
      'select * from browsing_sessions where id = $1 and tenant_id = $2',
      [sessionId, ownerCtx.tenantId],
    );
    if (!r.rowCount) return null;
    return getStoredLease(c, r.rows[0]);
  });
}

test('E2E-1 register tenant + owner context', { skip: !run }, async () => {
  const res = await registerTenant({
    business_name: 'E2E Test Cafe',
    owner_name: 'E2E Owner',
    email: `e2e-owner-${stamp}@test.dev`,
    password: 'Sup3rSecret!Pass',
  });
  assert.ok(res.tenant_id && res.user_id, 'tenant + owner created');
  ownerCtx = ownerContext(res.tenant_id, res.user_id, 'E2E Owner');
  mpesaTenantId = res.tenant_id;

  // Public signup can NEVER yield platform_super_admin
  const prole = await withContext({ role: 'service' }, (c) =>
    c.query(`select app.get_platform_role($1) as role`, [res.user_id]),
  );
  assert.equal(prole.rows[0].role ?? null, null, 'no platform admin from signup');
});

test('E2E-2 attendant invite → accept → login → permission flags', { skip: !run }, async () => {
  const email = `e2e-staff-${stamp}@test.dev`;
  const invite = await inviteAttendant(ownerCtx.tenantId, { id: ownerCtx.user.id, fullName: 'E2E Owner' }, {
    email, full_name: 'E2E Attendant',
  });
  assert.ok(invite.token, 'invite token issued');

  const accepted = await acceptInvitation({ token: invite.token, full_name: 'E2E Attendant', password: 'StaffPass123!' });
  assert.ok(accepted.user_id, 'attendant registered');

  const result = await login(email, 'StaffPass123!');
  assert.equal(result.memberships[0]?.role, 'attendant', 'attendant membership');

  const members = await listStaff(ownerCtx);
  const att = members.find((m: any) => m.email === email);
  assert.ok(att, 'attendant listed');
  assert.ok(typeof att.permissions.approve_cash === 'boolean', 'permission flags present');

  await updateStaff(ownerCtx, att.membership_id, {
    permissions: { ...att.permissions, approve_cash: true },
  });
  const after = (await listStaff(ownerCtx)).find((m: any) => m.email === email);
  assert.equal(after.permissions.approve_cash, true, 'owner can grant approve_cash');
});

test('E2E-3 workstation + install-token device registration', { skip: !run }, async () => {
  const code = `E2E${(stamp % 9000 + 1000).toString(36).toUpperCase()}`.slice(0, 6);
  const ws = await registerWorkstation(ownerCtx, {
    code, name: 'E2E Station 1', operating_system: 'linux',
  });
  wsId = ws.id;
  wsCode = ws.code;
  assert.equal(ws.status, 'locked', 'starts locked, never online without agent');

  const reg = await createRegistrationToken(ownerCtx, wsId);
  assert.ok(reg.token, 'install token minted (shown once)');

  const dev = await registerDevice({
    token: reg.token, hostname: 'e2e-ws1', operating_system: 'linux', agent_version: '1.0.0-e2e',
  });
  assert.ok(dev.device_public_id && dev.device_secret, 'device credential issued');
  deviceId = dev.device_public_id;
  deviceSecret = dev.device_secret;

  const auth = await authenticateDevice(deviceId, deviceSecret);
  assert.ok(auth, 'device authenticates with its secret');
  assert.equal(await authenticateDevice(deviceId, 'wrong-secret'), null, 'wrong secret rejected');
});

test('E2E-4 heartbeat → online status + honest reachability', { skip: !run }, async () => {
  const auth = (await authenticateDevice(deviceId, deviceSecret))!;
  const hb = await processHeartbeat(auth, {
    agent_version: '1.0.0-e2e',
    operating_system: 'linux',
    hostname: 'e2e-ws1',
    local_state: 'locked',
  });
  assert.ok(hb.server_time, 'server clock returned');
  assert.ok(hb.heartbeat_interval_seconds >= 10, 'interval advertised');

  const ws = (await listWorkstations(ownerCtx)).find((w: any) => w.id === wsId);
  assert.equal(ws.status, 'locked');
  assert.ok(ws.last_heartbeat_at, 'heartbeat recorded');
  assert.equal(ws.online, true, 'fresh heartbeat => reachable');
});

test('E2E-5 cash request → server-priced approval → lease + START_SESSION', { skip: !run }, async () => {
  const pub = await resolvePublicWorkstation(wsCode);
  assert.ok(pub, 'public workstation resolves by code');

  const req = await createCustomerRequest(pub!, { duration_minutes: 60, payment_method: 'cash' });
  assert.equal(req.status, 'awaiting_cash_confirmation');
  assert.ok(Number(req.quoted_amount) > 0, 'server-computed quote');
  assert.ok(req.expires_at, 'expiry set');

  // Pricing engine rejects amounts below the minimum charge - server side only
  const pricing = await loadPricing(ownerCtx.tenantId);
  const tooSmall = computeDurationFromAmount(pricing.config, 1);
  assert.equal(tooSmall.ok, false, 'tiny amount rejected by engine');

  const approved = await approveCash(ownerCtx, { requestId: req.id, actualAmount: Number(req.quoted_amount) });
  assert.ok(approved.session_id, 'session authorized');
  assert.ok(approved.receipt_number, 'receipt issued');
  assert.ok(approved.approved_duration_minutes >= 60, 'duration from server pricing');
  sessionId = approved.session_id;

  lease = await fetchLease();
  assert.ok(lease?.signature, 'signed lease stored');
  assert.equal(lease.payload.session_id, sessionId);
  assert.ok(new Date(lease.payload.expires_at).getTime() > Date.now(), 'lease in the future');

  const auth = (await authenticateDevice(deviceId, deviceSecret))!;
  const cmds = await claimCommands(auth, 10);
  const start = cmds.find((c: any) => c.command_type === 'START_SESSION');
  assert.ok(start, 'START_SESSION queued to device');
  assert.equal(start.status, 'delivered');
  assert.equal(start.payload.session_id, sessionId, 'session id in command payload');
  assert.equal(start.payload.lease.payload.session_id, sessionId, 'signed lease attached');
  assert.ok(start.payload.lease.signature, 'lease signature attached');

  await acknowledgeCommand(auth, { command_id: start.id, ok: true });
  const ws = (await listWorkstations(ownerCtx)).find((w: any) => w.id === wsId);
  assert.equal(ws.status, 'occupied', 'ack side-effect: occupied');
});

test('E2E-6 extension: new lease signed + EXTEND_SESSION queued', { skip: !run }, async () => {
  const before = await fetchLease();
  const beforeExpiry = new Date(before!.payload.expires_at).getTime();
  const ext = await extendSession(ownerCtx, sessionId, { minutes: 30, reason: 'paid' });
  assert.ok(new Date(ext.new_expires_at).getTime() > beforeExpiry, 'expiry moved forward');

  const after = await fetchLease();
  assert.ok(after!.signature !== before!.signature, 'freshly signed lease');

  const auth = (await authenticateDevice(deviceId, deviceSecret))!;
  const cmds = await claimCommands(auth, 10);
  assert.ok(cmds.some((c: any) => c.command_type === 'EXTEND_SESSION'), 'EXTEND queued');
});

test('E2E-7 terminate → TERMINATE command → ack locks workstation', { skip: !run }, async () => {
  const term = await terminateSession(ownerCtx, sessionId, 'customer_request');
  assert.equal(term.workstation_id, wsId, 'terminated against the right workstation');
  const termRow = await withContext(ownerCtx.db, (c) =>
    c.query('select status from browsing_sessions where id = $1', [sessionId]));
  assert.equal(termRow.rows[0].status, 'terminated', 'session row terminated');

  const auth = (await authenticateDevice(deviceId, deviceSecret))!;
  const cmds = await claimCommands(auth, 10);
  const t = cmds.find((c: any) => c.command_type === 'TERMINATE_SESSION');
  assert.ok(t, 'TERMINATE queued');
  await acknowledgeCommand(auth, { command_id: t.id, ok: true });

  const ws = (await listWorkstations(ownerCtx)).find((w: any) => w.id === wsId);
  assert.equal(ws.status, 'locked', 'locked after termination');
  assert.equal(ws.current_session_id, null, 'session cleared');
  assert.equal((await listSessions(ownerCtx, { status: 'active' })).length, 0, 'no live sessions');
});

test('E2E-8 M-Pesa callbacks: mismatch fails safely, success authorizes once', { skip: !run }, async () => {
  // Owner enables M-Pesa collection (off by default until configured).
  await withContext(ownerCtx.db, (c) =>
    c.query('update business_settings set allow_mpesa_payments = true where tenant_id = $1',
            [ownerCtx.tenantId]));
  const pub = await resolvePublicWorkstation(wsCode)!;

  // --- (a) amount mismatch: NO authorization, payment failed -------------
  const reqA = await createCustomerRequest(pub, {
    duration_minutes: 30, payment_method: 'mpesa', phone: '254712345678',
  });
  const checkoutA = `wsCO-bad-${stamp}`;
  await withContext({ role: 'service', tenantId: mpesaTenantId }, (c) =>
    c.query(
      `insert into payments (tenant_id, workstation_id, request_id, reference, method,
 amount, currency, status, mpesa_checkout_id, phone)
       values ($1,$2,$3,$4,'mpesa',$5,'KES','pending',$6,'254712345678')`,
      [mpesaTenantId, wsId, reqA.id, `PAY-BAD-${stamp}`, reqA.quoted_amount, checkoutA],
    ),
  );
  const badCb = await processMpesaCallback({
    Body: { stkCallback: {
      MerchantRequestID: 'm1', CheckoutRequestID: checkoutA, ResultCode: 0, ResultDesc: 'Success',
      CallbackMetadata: { Item: [{ Name: 'Amount', Value: 1 }] }, // wrong amount
    }},
  });
  assert.equal(badCb.status, 'invalid', 'mismatched amount never authorizes');
  const badPay = (await listPayments(ownerCtx, {})).find((p: any) => p.mpesa_checkout_id === checkoutA);
  assert.equal(badPay.status, 'failed', 'payment failed, not successful');

  // --- (b) verified success: authorizes exactly once, then idempotent ----
  const reqB = await createCustomerRequest(pub, {
    duration_minutes: 30, payment_method: 'mpesa', phone: '254712345678',
  });
  const checkoutB = `wsCO-good-${stamp}`;
  await withContext({ role: 'service', tenantId: mpesaTenantId }, (c) =>
    c.query(
      `insert into payments (tenant_id, workstation_id, request_id, reference, method,
 amount, currency, status, mpesa_checkout_id, phone)
       values ($1,$2,$3,$4,'mpesa',$5,'KES','pending',$6,'254712345678')`,
      [mpesaTenantId, wsId, reqB.id, `PAY-GOOD-${stamp}`, reqB.quoted_amount, checkoutB],
    ),
  );
  const okCb = await processMpesaCallback({
    Body: { stkCallback: {
      MerchantRequestID: 'm2', CheckoutRequestID: checkoutB, ResultCode: 0, ResultDesc: 'Success',
      CallbackMetadata: { Item: [
        { Name: 'Amount', Value: Number(reqB.quoted_amount) },
        { Name: 'MpesaReceiptNumber', Value: 'E2ERECEIPT1' },
      ]},
    }},
  });
  assert.equal(okCb.status, 'processed', 'verified callback processed');
  assert.ok((okCb as any).session_id, 'session authorized from verified payment');

  const dup = await processMpesaCallback({
    Body: { stkCallback: {
      MerchantRequestID: 'm2', CheckoutRequestID: checkoutB, ResultCode: 0, ResultDesc: 'Success',
      CallbackMetadata: { Item: [{ Name: 'Amount', Value: Number(reqB.quoted_amount) }]},
    }},
  });
  assert.equal(dup.status, 'duplicate', 'callback idempotent - no double grant');

  const goodPay = (await listPayments(ownerCtx, {})).find((p: any) => p.mpesa_checkout_id === checkoutB);
  assert.equal(goodPay.status, 'successful', 'payment successful after verified callback');
});

test('E2E-9 reports + audit reflect real activity', { skip: !run }, async () => {
  const fin = await financialReport(ownerCtx, {});
  assert.ok(Number(fin.totals.tx_success) >= 2, 'cash + mpesa successes counted');
  assert.ok(Number(fin.totals.gross) > 0, 'gross revenue > 0');
  assert.ok(Number(fin.totals.mpesa) > 0, 'mpesa revenue counted');

  const staff = await staffReport(ownerCtx, {});
  assert.ok(staff.rows.length >= 1, 'staff activity rows');

  const audit = await withContext(ownerCtx.db, (c) =>
    c.query('select action from audit_logs where tenant_id = $1 limit 1000', [ownerCtx.tenantId]),
  );
  const actions = audit.rows.map((r: any) => r.action);
  assert.ok(actions.length > 0, 'audit trail populated');
  assert.ok(actions.includes('tenant.register'), 'registration audited');
  assert.ok(actions.includes('payment.approve_cash'), 'cash approval audited');
  assert.ok(actions.some((a: string) => a.startsWith('session.')), 'session actions audited');
});
