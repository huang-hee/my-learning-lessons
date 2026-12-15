import { fileURLToPath } from 'node:url';
import { printResults } from './report.ts';
import { runContentChecks } from './run.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const failed = printResults(await runContentChecks(repoRoot), '内容检查');
process.exitCode = failed === 0 ? 0 : 1;
