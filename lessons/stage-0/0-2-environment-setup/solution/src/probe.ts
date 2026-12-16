// 读取本机工具版本的辅助函数：示例脚本和参考答案用它，判题也用同样的办法核对你填的值。
// 你不用改这个文件。
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

export type Tool = 'node' | 'pnpm' | 'git' | 'python' | 'uv';

// region tool-versions
/** 本机工具的版本：照着终端里命令的输出填写；Python、uv 还没装时填 null */
export interface ToolVersions {
  node: string;
  pnpm: string;
  git: string;
  python: string | null;
  uv: string | null;
}
// endregion tool-versions

// region commands
/** 每个工具查版本的命令，依次尝试；Windows 上 Python 的命令通常叫 python */
export const VERSION_COMMANDS: Record<Tool, readonly string[]> = {
  node: ['node --version'],
  pnpm: ['pnpm --version'],
  git: ['git --version'],
  python: ['python3 --version', 'python --version'],
  uv: ['uv --version'],
};
// endregion commands

/** 从命令输出里取出版本号，如 `git version 2.56.1` → `2.56.1`，`v24.22.2` → `24.22.2` */
export function versionOf(text: string): string | undefined {
  return /\d+\.\d+(?:\.\d+)?/.exec(text)?.[0];
}

/**
 * 仓库根目录：从 start 往上找 pnpm-workspace.yaml。
 * pnpm 会按仓库 package.json 的 packageManager 字段换成指定的版本，所以 pnpm 的版本要在仓库里查。
 */
export function findRepoRoot(start: string = process.cwd()): string {
  let dir = start;
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
  return dir;
}

export interface Probe {
  /** 实际运行的命令 */
  command: string;
  /** 命令输出的第一行 */
  output: string;
  version: string;
}

/** 在 cwd 里运行查版本的命令；命令不存在、运行失败或输出里没有版本号时返回 null */
export function probe(tool: Tool, cwd: string = findRepoRoot()): Probe | null {
  for (const command of VERSION_COMMANDS[tool]) {
    // 经过 shell 运行：Windows 上 pnpm 可能是 pnpm.cmd，不经过 shell 找不到
    const result = spawnSync(command, {
      cwd,
      shell: true,
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
    });
    if (result.error !== undefined || result.status !== 0) continue;
    const output = `${result.stdout}\n${result.stderr}`.trim().split(/\r?\n/)[0] ?? '';
    const version = versionOf(output);
    if (version !== undefined) return { command, output, version };
  }
  return null;
}

/** 读出全部工具的版本，参考答案就是这样填的 */
export function probeAll(cwd: string = findRepoRoot()): ToolVersions {
  const read = (tool: Tool) => probe(tool, cwd)?.output ?? null;
  return {
    node: read('node') ?? '',
    pnpm: read('pnpm') ?? '',
    git: read('git') ?? '',
    python: read('python'),
    uv: read('uv'),
  };
}
