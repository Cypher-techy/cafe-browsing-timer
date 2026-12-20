#!/usr/bin/env node
// Test runner: discovers tests directory *.test.ts / *.test.mjs files and
// runs them with the built-in node:test runner through tsx (TS support).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnv, ROOT } from './lib/env.mjs';

loadEnv(ROOT);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.mjs')) out.push(p);
  }
  return out;
}

const filter = process.argv[2];
let files = walk(path.join(ROOT, 'tests'));
if (filter) files = files.filter((f) => f.includes(filter));
if (files.length === 0) {
  console.log('[test] no test files found');
  process.exit(0);
}
console.log(`[test] running ${files.length} file(s)`);
const res = spawnSync(
  process.execPath,
  ['--import', 'tsx', '--test', ...files],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, TSX_TSCONFIG_PATH: path.join(ROOT, 'apps/web/tsconfig.json') },
  },
);
process.exit(res.status ?? 1);
