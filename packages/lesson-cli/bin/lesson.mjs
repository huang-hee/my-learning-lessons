// pnpm lesson 的入口：先检查 Node 版本，版本太低时给出需要的版本和下载链接，
// 而不是让学习者先看到一堆语法错误或堆栈。通过检查后再加载用 TypeScript 写的命令。
import { readFileSync } from 'node:fs';
import { nodeVersionProblem } from './node-version.mjs';

const manifest = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
);
const problem = nodeVersionProblem(
  process.versions.node,
  manifest.engines && manifest.engines.node,
);
if (problem !== null) {
  console.error(problem);
  // 与 src/exit-codes.ts 的 ExitCode.environment 一致
  process.exit(3);
}

import('../src/cli.ts');
