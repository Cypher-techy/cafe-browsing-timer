#!/usr/bin/env node
/**
 * Secure first-admin provisioning wrapper (runs scripts/provision.impl.ts
 * through tsx). See the file header for usage. Public signup can NEVER
 * create a platform administrator - this CLI is the only path.
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnv, ROOT } from './lib/env.mjs';

loadEnv(ROOT);
const res = spawnSync(
  process.execPath,
  ['--import', 'tsx', path.join(ROOT, 'scripts/provision.impl.ts'), ...process.argv.slice(2)],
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
