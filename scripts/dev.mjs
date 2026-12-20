#!/usr/bin/env node
/**
 * Development orchestrator:
 *   1. create .env from .env.example on first run (never overwrites)
 *   2. start the embedded PostgreSQL (creates the app database)
 *   3. apply pending migrations
 *   4. start the Next.js dev server on 0.0.0.0:3000
 *
 * Usage: npm run dev
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { loadEnv, ROOT } from './lib/env.mjs';

// 1. .env bootstrap ----------------------------------------------------------
const envFile = path.join(ROOT, '.env');
if (!fs.existsSync(envFile)) {
  const example = path.join(ROOT, '.env.example');
  if (fs.existsSync(example)) {
    fs.copyFileSync(example, envFile);
    console.log('[dev] created .env from .env.example');
  }
}
loadEnv(ROOT);

function run(label, cmd, args) {
  console.log(`[dev] ${label}...`);
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: process.env });
  if (res.status !== 0) {
    console.error(`[dev] ${label} failed (exit ${res.status})`);
    process.exit(res.status ?? 1);
  }
}

// 2. Database ----------------------------------------------------------------
run('starting database', process.execPath, ['scripts/db.mjs', 'start']);

// 3. Migrations --------------------------------------------------------------
run('applying migrations', process.execPath, ['scripts/migrate.mjs']);

// 4. Next.js dev server ------------------------------------------------------
console.log('[dev] starting Next.js dev server on http://localhost:3000');
const child = spawn('npm', ['run', 'dev', '-w', '@cyberdeck/web'], {
  cwd: ROOT,
  stdio: 'inherit',
  env: process.env,
});
const forward = (sig) => () => child.kill(sig);
process.on('SIGINT', forward('SIGINT'));
process.on('SIGTERM', forward('SIGTERM'));
child.on('exit', (code) => process.exit(code ?? 0));
