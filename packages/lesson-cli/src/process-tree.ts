import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

export interface ProcessInfo {
  pid: number;
  parent: number;
  /** 占用的物理内存，字节 */
  memory: number;
  name: string;
}

/** 单个判题进程最多能用的内存。无限追加时，在拖慢整台电脑之前结束。 */
export const PROCESS_MEMORY_LIMIT = 2 * 1024 ** 3;

/** 用例里也可能编译代码，编译器和链接器用得多不是练习的问题 */
const BUILD_TOOLS = /^(?:cargo|rustc|cc|c\+\+|clang.*|ld.*|lld|link|node)(?:\.exe)?$/;

/** 本机的全部进程。Windows 上没有便宜的办法，返回空，不检查内存。 */
function processes(): ProcessInfo[] {
  if (process.platform === 'win32') return [];
  if (process.platform === 'linux') {
    return readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name) => {
        try {
          const status = readFileSync(`/proc/${name}/status`, 'utf8');
          const field = (key: string) => new RegExp(`^${key}:\\s*(\\S+)`, 'm').exec(status)?.[1];
          return [
            {
              pid: Number(name),
              parent: Number(field('PPid')),
              memory: Number(field('VmRSS') ?? 0) * 1024,
              name: field('Name') ?? '',
            },
          ];
        } catch {
          return [];
        }
      });
  }
  const { stdout } = spawnSync('ps', ['-axo', 'pid=,ppid=,rss=,comm='], { encoding: 'utf8' });
  return (stdout ?? '').split('\n').flatMap((line) => {
    const fields = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (fields === null) return [];
    const [, pid, parent, rss, name] = fields;
    return [
      {
        pid: Number(pid),
        parent: Number(parent),
        memory: Number(rss) * 1024,
        name: basename(name!),
      },
    ];
  });
}

/** root 和它启动的全部进程 */
export function processTree(
  root: number,
  all: readonly ProcessInfo[] = processes(),
): ProcessInfo[] {
  const tree = all.filter(({ pid }) => pid === root);
  for (const current of tree) tree.push(...all.filter(({ parent }) => parent === current.pid));
  return tree;
}

/** 用内存超过上限的进程，不算编译工具 */
export function overLimit(
  tree: readonly ProcessInfo[],
  limit = PROCESS_MEMORY_LIMIT,
): ProcessInfo | undefined {
  return tree.find(({ memory, name }) => memory > limit && !BUILD_TOOLS.test(name));
}

export function killProcesses(tree: readonly ProcessInfo[]): void {
  for (const { pid } of tree) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // 已经结束了
    }
  }
}
