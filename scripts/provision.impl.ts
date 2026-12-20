/**
 * Secure platform-super-admin provisioning.
 *
 * This is the ONLY path that can ever create a platform_super_admin, and it
 * runs OUTSIDE the web application, against the owner database connection
 * ( OWNER_DATABASE_URL - never exposed to the app runtime ). Public
 * registration can never grant this role (verified by tests).
 *
 * Usage:
 *   PROVISION_ADMIN_PASSWORD='...' node scripts/provision-admin.mjs \
 *     --email=admin@example.com --name='Platform Admin'
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(ROOT);

import pg from 'pg';
import { hashPassword } from '@cyberdeck/security';

function arg(name: string): string | undefined {
  const prefix = `--${name}`;
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === prefix) return process.argv[i + 1];
    if (a.startsWith(`${prefix}=`)) return a.slice(prefix.length + 1);
  }
  return undefined;
}

async function main() {
  const email = (arg('email') ?? process.env.PROVISION_ADMIN_EMAIL ?? '').toLowerCase().trim();
  const name = arg('name') ?? 'Platform Administrator';
  const password = arg('password') ?? process.env.PROVISION_ADMIN_PASSWORD ?? '';

  if (!email || !email.includes('@')) {
    console.error('usage: provision-admin --email=admin@example.com [--name="..."] (password via PROVISION_ADMIN_PASSWORD env)');
    process.exit(2);
  }
  if (password.length < 12) {
    console.error('error: password must be at least 12 characters (set PROVISION_ADMIN_PASSWORD)');
    process.exit(2);
  }

  // OWNER_DATABASE_URL targets the maintenance db ('/postgres'); provisioning
  // writes into the application database itself.
  let url = process.env.OWNER_DATABASE_URL
    ?? 'postgresql://cyberdeck@127.0.0.1:5433/postgres';
  if (url.endsWith('/postgres')) url = `${url.slice(0, -'/postgres'.length)}/cyberdeck`;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const exists = await client.query('select 1 from auth_users where email = $1', [email]);
    if (exists.rowCount) {
      // Never silently escalate an existing account.
      const already = await client.query(
        'select 1 from platform_admins pa join auth_users u on u.id = pa.user_id where u.email = $1 and pa.active',
        [email],
      );
      console.error(already.rowCount
        ? `error: ${email} is already an active platform admin`
        : `error: ${email} already exists - refusing to modify an existing account`);
      process.exit(1);
    }

    const { hash, salt } = hashPassword(password);
    await client.query('begin');
    const user = await client.query(
      `insert into auth_users (email, password_hash, password_salt, status)
       values ($1, $2, $3, 'active') returning id`,
      [email, hash, salt],
    );
    const userId = user.rows[0].id as string;
    await client.query(
      'insert into profiles (id, full_name) values ($1, $2)',
      [userId, name],
    );
    await client.query(
      `insert into platform_admins (user_id, role, granted_by, active)
       values ($1, 'platform_super_admin', null, true)`,
      [userId],
    );
    await client.query(
      `select app.audit(null, 'platform.admin_provisioned', 'user', $1::text,
                        jsonb_build_object('email', $2::text, 'method', 'cli'),
                        'success', $3::uuid, 'system', $4)`,
      [userId, email, userId, name],
    );
    await client.query('commit');
    console.log(`[provision] platform_super_admin created: ${email}`);
    console.log('[provision] sign in at /login - platform console is at /admin');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    console.error('[provision] failed:', (err as Error).message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main();
