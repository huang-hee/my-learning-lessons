import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// 用法和 java.ts 一样。判题代码发现问题出在这台电脑上（端口被别的程序占了、临时数据库
// 没有起来），就把说明写进 MLL_JUDGE_ENVIRONMENT 指的文件：再判一次，还是这样就按
// 判题环境的问题报告，不算练习没有满足要求。

const RETRY_WITHIN_MS = 40_000;
const adapter = fileURLToPath(
  new URL('../../../../packages/lesson-cli/src/java.ts', import.meta.url),
);
const report = process.argv[4];
const note = `${report}.environment`;

async function judge() {
  rmSync(note, { force: true });
  const child = spawn(process.execPath, [adapter, ...process.argv.slice(2)], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, MLL_JUDGE_ENVIRONMENT: note },
  });
  let portInUse = false;
  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    portInUse ||= /PortInUseException|Address already in use/.test(chunk.toString());
  });
  const [code] = await once(child, 'close');
  if (existsSync(note)) return { code, problem: readFileSync(note, 'utf8') };
  return { code, problem: portInUse ? '应用要用的端口被别的程序占了' : undefined };
}

const started = performance.now();
let result = await judge();
if (result.problem !== undefined && performance.now() - started < RETRY_WITHIN_MS) {
  result = await judge();
}
if (result.problem !== undefined) {
  const environment = `${result.problem}。\n这不是练习代码的问题，重新运行一次判题。`;
  writeFileSync(report, JSON.stringify({ results: [], environment }));
}
process.exitCode = result.problem === undefined ? (result.code ?? 1) : 1;
