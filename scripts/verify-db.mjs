#!/usr/bin/env node
/**
 * Schema + security verification.
 *   node scripts/verify-db.mjs
 *
 * Confirms: required tables, foreign keys, RLS enabled, policies present,
 * unique constraints, critical indexes, required functions, role separation,
 * and performs LIVE Row Level Security tests as the `app_api` role.
 */
import { loadEnv, ROOT } from './lib/env.mjs';

loadEnv(ROOT);

const OWNER = process.env.DB_USER || 'cyberdeck';
const PORT = parseInt(process.env.DATABASE_PORT || '5433', 10);
const APP_DB = 'cyberdeck';

const REQUIRED_TABLES = [
  'tenants', 'tenant_memberships', 'profiles', 'platform_settings',
  'subscription_plans', 'tenant_subscriptions', 'tenant_feature_limits',
  'business_profiles', 'business_settings', 'payment_provider_configs',
  'workstations', 'workstation_devices', 'workstation_heartbeats',
  'workstation_events', 'workstation_commands', 'workstation_maintenance_logs',
  'customer_session_requests', 'browsing_sessions', 'session_extensions',
  'pricing_plans', 'pricing_rules', 'pricing_packages',
  'payments', 'payment_attempts', 'mpesa_callback_events', 'refunds', 'receipts',
  'audit_logs', 'notifications', 'device_credentials_check_skip',
  'security_events', 'auth_users', 'platform_admins', 'staff_invitations',
  'password_reset_tokens', 'device_registration_tokens',
];

const REQUIRED_FUNCTIONS = [
  'app.current_user_id', 'app.current_tenant_id', 'app.current_workstation_id',
  'app.current_role_name', 'app.is_platform_admin', 'app.set_session_context',
  'app.is_tenant_owner', 'app.register_tenant', 'app.create_attendant_account',
  'app.accept_staff_invitation', 'app.authenticate_user', 'app.create_password_reset',
  'app.consume_password_reset', 'app.audit', 'app.notify',
  'app.dashboard_overview', 'app.report_financial', 'app.report_workstations',
  'app.report_staff', 'app.record_security_event', 'app.next_command_seq',
  'app.default_attendant_permissions',
];

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  PASS  ${name}${detail ? `  (${detail})` : ''}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}${detail ? `  - ${detail}` : ''}`);
  }
}

async function main() {
  const { Client } = await import('pg');

  const owner = new Client({ host: '127.0.0.1', port: PORT, user: OWNER, database: APP_DB });
  await owner.connect();

  console.log('\n== Required tables ==');
  const tables = await owner.query(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'`,
  );
  const tableSet = new Set(tables.rows.map((r) => r.relname));
  for (const t of REQUIRED_TABLES) {
    if (t === 'device_credentials_check_skip') continue; // folded into workstation_devices
    check(`table ${t}`, tableSet.has(t));
  }

  console.log('\n== Row Level Security enabled ==');
  const noRls = await owner.query(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
  );
  check('all tables have RLS enabled', noRls.rowCount === 0,
    noRls.rows.map((r) => r.relname).join(', ') || `${tableSet.size} tables`);

  console.log('\n== Policies ==');
  const polCount = await owner.query(
    `select count(*)::int as n from pg_policies where schemaname = 'public'`,
  );
  check('policies defined', polCount.rows[0].n >= 30, `${polCount.rows[0].n} policies`);

  console.log('\n== Foreign keys (sample critical) ==');
  const fks = await owner.query(
    `select conrelid::regclass::text as table_name, conname
       from pg_constraint where contype = 'f'`,
  );
  const fkSet = new Set(fks.rows.map((r) => `${r.table_name}:${r.conname}`));
  for (const fk of [
    'tenant_memberships:tenant_memberships_user_fk',
    'business_profiles:business_profiles_tenant_id_fkey',
    'workstations:workstations_tenant_id_fkey',
    'workstation_devices:workstation_devices_workstation_id_fkey',
    'browsing_sessions:browsing_sessions_workstation_id_fkey',
    'payments:payments_session_id_fkey',
    'receipts:receipts_payment_id_fkey',
  ]) {
    check(`fk ${fk}`, fkSet.has(fk));
  }

  console.log('\n== Unique constraints / indexes ==');
  const idx = await owner.query(
    `select indexname from pg_indexes where schemaname = 'public'`,
  );
  const idxSet = new Set(idx.rows.map((r) => r.indexname));
  for (const i of [
    'uq_sessions_one_live_per_workstation',
    'uq_payments_idem',
    'uq_attempts_checkout',
    'uq_requests_idem',
    'tenants_slug_key',
    'auth_users_email_key',
    'workstations_tenant_id_code_key',
    'receipts_payment_id_key',
    'uq_pricing_rules_active',
  ]) {
    check(`index ${i}`, idxSet.has(i));
  }

  console.log('\n== Functions ==');
  const fnRows = await owner.query(
    `select n.nspname || '.' || p.proname as fn
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('app','public')`,
  );
  const fnSet = new Set(fnRows.rows.map((r) => r.fn));
  for (const f of REQUIRED_FUNCTIONS) check(`function ${f}`, fnSet.has(f));

  console.log('\n== Role separation ==');
  const roles = await owner.query(`select rolname, rolsuper, rolbypassrls from pg_roles`);
  const roleMap = new Map(roles.rows.map((r) => [r.rolname, r]));
  const appApi = roleMap.get('app_api');
  check('role app_api exists', !!appApi);
  check('app_api is not superuser', appApi && !appApi.rolsuper);
  check('app_api has no BYPASSRLS', appApi && !appApi.rolbypassrls);

  console.log('\n== LIVE security tests (as app_api) ==');
  const app = new Client({ host: '127.0.0.1', port: PORT, user: 'app_api', database: APP_DB });
  await app.connect();
  try {
    // 1. app_api must not read auth material
    let denied = false;
    try {
      await app.query('select password_hash from auth_users limit 1');
    } catch (e) {
      denied = /permission denied/.test(e.message);
    }
    check('app_api cannot read auth_users', denied);

    denied = false;
    try {
      await app.query('select consumer_key_encrypted from payment_provider_configs limit 1');
    } catch (e) {
      denied = /permission denied/.test(e.message);
    }
    check('app_api cannot read M-Pesa secrets', denied);

    denied = false;
    try {
      await app.query('select secret_hash from workstation_devices limit 1');
    } catch (e) {
      denied = /permission denied/.test(e.message);
    }
    check('app_api cannot read device secrets', denied);

    // 2. Without context: tenant tables return nothing
    await app.query('begin');
    await app.query(`select app.set_session_context(null, null, 'user', null)`);
    const anonRows = await app.query('select count(*)::int as n from payments');
    check('no tenant context -> no payments visible', anonRows.rows[0].n === 0);
    await app.query('commit');

    // 3. Two fabricated tenant contexts must see disjoint data (RLS boundary)
    //    Insert two tenants as owner first.
    await owner.query(`select app.set_session_context(null, null, 'platform_super_admin', null)`);
    const seed = await owner.query(`
      insert into tenants (name, slug, status) values
        ('RLS Test A', 'rls-test-a', 'active'),
        ('RLS Test B', 'rls-test-b', 'active')
      returning id, slug
    `);
    const [a, b] = seed.rows;
    await owner.query(
      `insert into payments (tenant_id, reference, method, amount, status)
       values ($1, 'PAY-RLS-A', 'cash', 100, 'successful'),
              ($2, 'PAY-RLS-B', 'cash', 200, 'successful')`,
      [a.id, b.id],
    );

    await app.query('begin');
    await app.query(`select app.set_session_context(null, $1, 'owner', null)`, [a.id]);
    const seeA = await app.query(`select reference from payments`);
    const aRefs = seeA.rows.map((r) => r.reference);
    check('tenant A sees only its payments',
      aRefs.length === 1 && aRefs[0] === 'PAY-RLS-A', aRefs.join(','));
    await app.query('commit');

    await app.query('begin');
    await app.query(`select app.set_session_context(null, $1, 'owner', null)`, [b.id]);
    const seeB = await app.query(`select reference from payments`);
    const bRefs = seeB.rows.map((r) => r.reference);
    check('tenant B sees only its payments',
      bRefs.length === 1 && bRefs[0] === 'PAY-RLS-B', bRefs.join(','));
    await app.query('commit');

    // 4. Platform admin role still cannot read tenant payments via RLS
    await app.query('begin');
    await app.query(`select app.set_session_context(null, null, 'platform_super_admin', null)`);
    const adminPay = await app.query('select count(*)::int as n from payments');
    check('platform super admin cannot read tenant payments', adminPay.rows[0].n === 0);
    await app.query('commit');

    // 5. Append-only audit_logs
    let immutable = false;
    try {
      await owner.query('begin');
      await owner.query(
        `insert into audit_logs (tenant_id, action, actor_type) values ($1, 'verify.test', 'system')`,
        [a.id],
      );
      await owner.query(`update audit_logs set action = 'tampered' where action = 'verify.test'`);
      await owner.query('rollback');
    } catch (e) {
      immutable = /append-only/.test(e.message);
      await owner.query('rollback').catch(() => {});
    }
    check('audit_logs blocks UPDATE (append-only)', immutable);

    // cleanup test tenants (payments cascade? payments references tenants on delete cascade -> yes)
    await owner.query(`delete from tenants where slug in ('rls-test-a','rls-test-b')`);
  } finally {
    await app.end();
    await owner.query('reset role').catch(() => {});
    await owner.end();
  }

  console.log(`\n==== RESULT: ${pass} passed, ${fail} failed ====`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[verify] error:', err.message);
  process.exit(1);
});
