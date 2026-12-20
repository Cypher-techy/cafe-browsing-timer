#!/usr/bin/env node
/**
 * Ordered SQL migration runner.
 *   node scripts/migrate.mjs           apply pending migrations
 *   node scripts/migrate.mjs --status  show applied/pending
 *
 * Connects as the database OWNER (DB_USER) because migrations create roles,
 * SECURITY DEFINER functions and RLS policies. The application itself runs as
 * the restricted role `app_api`.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadEnv, ROOT } from './lib/env.mjs';

loadEnv(ROOT);

const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const OWNER = process.env.DB_USER || 'cyberdeck';
const PORT = parseInt(process.env.DATABASE_PORT || '5433', 10);
const APP_DB = 'cyberdeck';

function ownerUrl() {
  if (process.env.OWNER_DATABASE_URL) return process.env.OWNER_DATABASE_URL;
  return `postgresql://${OWNER}@127.0.0.1:${PORT}/${APP_DB}`;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function main() {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: ownerUrl() });
  await client.connect();

  try {
    await client.query(`
      create table if not exists schema_migrations (
        version     text primary key,
        checksum    text not null,
        applied_at  timestamptz not null default now(),
        duration_ms integer
      )
    `);

    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const appliedRes = await client.query('select version, checksum from schema_migrations');
    const applied = new Map(appliedRes.rows.map((r) => [r.version, r.checksum]));

    const statusOnly = process.argv.includes('--status');
    let pending = 0;

    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = sha256(sql);
      const already = applied.get(file);

      if (already) {
        if (already !== checksum) {
          console.warn(`[migrate] WARN ${file}: checksum changed after apply (edit history?)`);
        }
        console.log(`[migrate] applied  ${file}`);
        continue;
      }
      pending += 1;
      if (statusOnly) {
        console.log(`[migrate] pending  ${file}`);
        continue;
      }

      console.log(`[migrate] applying ${file} ...`);
      const started = Date.now();
      try {
        await client.query('begin');
        await client.query(sql);
        await client.query(
          'insert into schema_migrations (version, checksum, duration_ms) values ($1, $2, $3)',
          [file, checksum, Date.now() - started],
        );
        await client.query('commit');
        console.log(`[migrate] ok       ${file} (${Date.now() - started}ms)`);
      } catch (err) {
        await client.query('rollback').catch(() => {});
        console.error(`[migrate] FAILED   ${file}`);
        console.error(err.message);
        process.exitCode = 1;
        break;
      }
    }

    if (!statusOnly && process.exitCode !== 1) {
      console.log(`[migrate] done (${files.length} total, ${pending} newly applied)`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[migrate] error:', err.message);
  process.exit(1);
});
