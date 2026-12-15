import { fileURLToPath } from 'node:url';
import { sizeChecks } from './checks/index.ts';
import { printResults } from './report.ts';
import { runContentChecks } from './run.ts';

// 构建之后运行：检查生成的图片和站点产物，产物不存在时判为失败
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const failed = printResults(await runContentChecks(repoRoot, sizeChecks), '体积检查');
process.exitCode = failed === 0 ? 0 : 1;
