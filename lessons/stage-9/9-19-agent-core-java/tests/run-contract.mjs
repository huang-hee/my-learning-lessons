import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);

const repo = process.env.MLL_MAVEN_REPO ?? join(tmpdir(), 'mll-919-m2');
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const build = spawnSync(
  'mvn',
  ['-q', `-Dmaven.repo.local=${repo}`, 'package'],
  { cwd: target, stdio: 'inherit' },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const contract = spawnSync(
  process.execPath,
  ['projects/agent-core/contract-tests/src/cli.ts', '--target', target, '--junit', report],
  { cwd: repoRoot, stdio: 'inherit' },
);
process.exit(contract.status ?? 1);
