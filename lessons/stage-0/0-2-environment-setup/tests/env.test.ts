import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import type * as EnvModule from '../solution/src/env.ts';
import { probe, versionOf, type Tool } from '../solution/src/probe.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..', '..');
// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { env } = (await import(join(target, 'src', 'env.ts'))) as typeof EnvModule;

// 仓库的要求以根 package.json 为准，升级时不用改判题
const rootPackage = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
  engines: { node: string };
  packageManager: string;
};
const NODE_MIN = versionOf(rootPackage.engines.node) ?? '';
const PNPM_REQUIRED = versionOf(rootPackage.packageManager) ?? '';

const INSTALL: Record<Tool, string> = {
  node: 'https://nodejs.org/en/download',
  pnpm: 'https://pnpm.io/installation',
  git: 'https://git-scm.com/install/',
  // 课文的做法是只装 uv，Python 交给 uv 按需下载
  python: 'https://docs.astral.sh/uv/getting-started/installation/',
  uv: 'https://docs.astral.sh/uv/getting-started/installation/',
};

/** 按「说明、期望、实际」三段抛出，判题输出会分开显示 */
function fail(message: string, expected: string, actual: string): never {
  throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * 核对填的值和本机一致：填的可以是命令的整行输出，也可以只有版本号，
 * 比较的是从中取出的版本号。返回本机的版本。
 */
function checkFilled(tool: Tool, label: string, filled: string): string {
  const actual = probe(tool, repoRoot);
  if (actual === null) {
    fail(
      `本机没有找到 ${label}（运行 ${tool} 的版本命令失败）。安装方法：${INSTALL[tool]}，装好后重新打开终端`,
      `能运行的 ${label}`,
      '没有找到',
    );
  }
  if (filled.trim() === '') {
    fail(
      `env.ts 里的 ${tool} 还没有填。在仓库根目录运行 ${actual.command}，把输出填进去`,
      actual.output,
      '（空）',
    );
  }
  if (versionOf(filled) !== actual.version) {
    fail(
      `env.ts 里的 ${tool} 和本机不一致。在仓库根目录重新运行 ${actual.command}，按输出改正`,
      actual.output,
      filled,
    );
  }
  return actual.version;
}

test('Node.js：填的是本机的版本，且不低于仓库要求', () => {
  const version = checkFilled('node', 'Node.js', env.node);
  if (compareVersions(version, NODE_MIN) < 0) {
    fail(
      `本机的 Node.js 版本太低，仓库要求 ${NODE_MIN} 或更高（根目录 package.json 的 engines.node）。安装方法：${INSTALL.node}`,
      `${NODE_MIN} 或更高`,
      version,
    );
  }
});

test('pnpm：填的是在仓库里运行 pnpm --version 的结果，且是仓库指定的版本', () => {
  const version = checkFilled('pnpm', 'pnpm', env.pnpm);
  if (version !== PNPM_REQUIRED) {
    fail(
      `在仓库里运行的 pnpm 不是仓库指定的版本（根目录 package.json 的 packageManager）。安装方法：${INSTALL.pnpm}`,
      PNPM_REQUIRED,
      version,
    );
  }
});

test('Git：填的是本机的版本', () => {
  checkFilled('git', 'Git', env.git);
});

test('Python 和 uv：填了版本的要与本机一致，没装或暂时不用的填 null', () => {
  for (const tool of ['python', 'uv'] as const) {
    const filled = env[tool];
    // 第 3 阶段才用到，没装或暂时不用时填 null 就行
    if (filled === null) continue;
    const actual = probe(tool, repoRoot);
    if (actual === null) {
      fail(
        `本机没有找到 ${tool}，却填了版本。没装或暂时不用就填 null；第 3 阶段之前只装 uv，Python 交给它：${INSTALL[tool]}`,
        'null',
        JSON.stringify(filled),
      );
    }
    checkFilled(tool, tool, filled);
  }
});

test('环境检查 pnpm lesson doctor 0.2 通过', () => {
  // 用正在运行判题的这个 Node 执行课程命令，结果和你在终端里运行的一样
  const result = spawnSync(
    process.execPath,
    [join(repoRoot, 'packages', 'lesson-cli', 'bin', 'lesson.mjs'), 'doctor', '0.2'],
    { cwd: repoRoot, encoding: 'utf8', timeout: 30_000, env: { ...process.env, NO_COLOR: '1' } },
  );
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    fail(
      `在仓库根目录运行 pnpm lesson doctor 0.2，按输出里 ✗ 那一行的提示处理。输出：\n${output}`,
      '退出码 0（环境没有问题）',
      `退出码 ${result.status ?? '无（命令没能运行）'}`,
    );
  }
});
