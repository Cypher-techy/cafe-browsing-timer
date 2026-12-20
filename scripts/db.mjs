#!/usr/bin/env node
/**
 * Embedded PostgreSQL lifecycle for local development.
 *   node scripts/db.mjs start|stop|status|ensure
 *
 * Uses the real PostgreSQL server binaries shipped by @embedded-postgres/*.
 * Production deployments use Supabase / managed PostgreSQL instead - see
 * docs/deployment.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawnSync, spawn } from 'node:child_process';
import { loadEnv, ROOT } from './lib/env.mjs';

loadEnv(ROOT);

const DATA_DIR = path.resolve(ROOT, process.env.DB_DATA_DIR || '.data/pg');
const SOCK_DIR = path.resolve(ROOT, '.data/pgsock');
const LOG_FILE = path.resolve(ROOT, '.data/pg.log');
const PORT = parseInt(process.env.DATABASE_PORT || '5433', 10);
const DB_USER = process.env.DB_USER || 'cyberdeck';
const APP_DB = 'cyberdeck';

function pgBinDir() {
  const plat = { linux: 'linux', darwin: 'darwin', win32: 'windows' }[process.platform];
  const arch = { x64: 'x64', arm64: 'arm64', arm: 'arm', ia32: 'ia32' }[process.arch];
  if (process.platform === 'win32') {
    throw new Error('Embedded PostgreSQL dev mode targets Linux/macOS. On Windows use Docker or Supabase - see docs/deployment.md');
  }
  const pkg = `@embedded-postgres/${plat}-${arch}`;
  const dir = path.join(ROOT, 'node_modules', pkg, 'native', 'bin');
  if (!fs.existsSync(path.join(dir, 'postgres')) && !fs.existsSync(path.join(dir, 'postgres.exe'))) {
    throw new Error(`PostgreSQL binaries not found at ${dir}. Run: npm install`);
  }
  return dir;
}

function pgEnv() {
  const bin = pgBinDir();
  const lib = path.join(path.dirname(bin), '..', 'lib');
  const env = { ...process.env };
  env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${lib}:${env.LD_LIBRARY_PATH}` : lib;
  return env;
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', env: pgEnv(), ...opts });
  return res;
}

function tcpProbe() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: PORT }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
    socket.setTimeout(1200, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function isReady() {
  return await tcpProbe();
}

async function waitForReady(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await tcpProbe()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return await tcpProbe();
}

function initDb() {
  fs.mkdirSync(path.dirname(DATA_DIR), { recursive: true });
  fs.mkdirSync(SOCK_DIR, { recursive: true });
  if (fs.existsSync(path.join(DATA_DIR, 'PG_VERSION'))) return false;
  console.log(`[db] initializing cluster at ${DATA_DIR}`);
  const bin = pgBinDir();
  const res = run(path.join(bin, 'initdb'), [
    '-D', DATA_DIR,
    '-U', DB_USER,
    '-E', 'UTF8',
    '--auth-local=trust',
    '--auth-host=trust', // loopback-only dev cluster; production uses SCRAM/TLS
    '--no-sync',
  ]);
  if (res.status !== 0) {
    console.error(res.stdout, res.stderr);
    throw new Error('initdb failed');
  }
  return true;
}

function startPostgres() {
  const bin = pgBinDir();
  const logFd = fs.openSync(LOG_FILE, 'a');
  const child = spawn(path.join(bin, 'pg_ctl'), [
    '-D', DATA_DIR,
    '-l', LOG_FILE,
    '-o', `-p ${PORT} -k ${SOCK_DIR} -c listen_addresses=127.0.0.1 -c max_connections=120`,
    'start',
  ], { env: pgEnv(), stdio: ['ignore', logFd, logFd], detached: false });
  child.on('exit', () => fs.closeSync(logFd));
  return child;
}

async function ensureDatabase() {
  // Connect to the default 'postgres' database as the cluster owner and
  // create the application database if missing. Also verify role app_api
  // exists (created by migration 020).
  const { Client } = await import('pg');
  const client = new Client({
    host: '127.0.0.1', port: PORT, user: DB_USER, database: 'postgres',
  });
  await client.connect();
  try {
    const dbs = await client.query('select datname from pg_database where datname = $1', [APP_DB]);
    if (dbs.rowCount === 0) {
      console.log(`[db] creating database ${APP_DB}`);
      await client.query(`create database ${APP_DB}`);
    }
  } finally {
    await client.end();
  }
}

async function start() {
  if (await isReady()) {
    console.log(`[db] already running on 127.0.0.1:${PORT}`);
    await ensureDatabase();
    return;
  }
  initDb();
  if (!(await isReady())) startPostgres();
  const ok = await waitForReady();
  if (!ok) {
    console.error(fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8').slice(-4000) : '');
    throw new Error('PostgreSQL did not become ready');
  }
  await ensureDatabase();
  console.log(`[db] ready on 127.0.0.1:${PORT} (data: ${DATA_DIR})`);
}

async function stop() {
  if (!fs.existsSync(path.join(DATA_DIR, 'PG_VERSION'))) {
    console.log('[db] no cluster found');
    return;
  }
  const bin = pgBinDir();
  const res = run(path.join(bin, 'pg_ctl'), ['-D', DATA_DIR, '-m', 'fast', 'stop']);
  console.log(res.status === 0 ? '[db] stopped' : `[db] stop said: ${res.stderr || res.stdout}`);
}

async function status() {
  const running = await isReady();
  console.log(running ? `[db] running on 127.0.0.1:${PORT}` : '[db] not running');
  process.exit(running ? 0 : 1);
}

const cmd = process.argv[2] || 'ensure';
const map = { start, ensure: start, stop, status };
if (!map[cmd]) {
  console.error('usage: db.mjs start|stop|status|ensure');
  process.exit(2);
}
Promise.resolve(map[cmd]()).catch((err) => {
  console.error('[db] error:', err.message);
  process.exit(1);
});
