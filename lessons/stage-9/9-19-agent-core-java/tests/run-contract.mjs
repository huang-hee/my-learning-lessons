import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const contract = spawnSync(
  process.execPath,
  [
    join(repoRoot, 'projects/agent-core/contract-tests/run-contract.mjs'),
    '--target',
    target,
    '--junit',
    report,
  ],
  { cwd: repoRoot, stdio: 'inherit' },
);
process.exit(contract.status ?? 1);
