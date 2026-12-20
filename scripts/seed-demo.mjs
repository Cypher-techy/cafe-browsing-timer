#!/usr/bin/env node
/**
 * Demo seed wrapper - runs scripts/seed.impl.ts through tsx so it can reuse
 * the platform's TypeScript service layer directly.
 * Usage: npm run seed:demo
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib/env.mjs';

const res = spawnSync(
  process.execPath,
  ['--import', 'tsx', path.join(ROOT, 'scripts/seed.impl.ts')],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      TSX_TSCONFIG_PATH: path.join(ROOT, 'apps/web/tsconfig.json'),
    },
  },
);
process.exit(res.status ?? 1);
