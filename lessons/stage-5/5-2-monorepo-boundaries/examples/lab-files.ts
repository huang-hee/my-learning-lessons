import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const template = join(import.meta.dirname, 'lab');
const repo = join(import.meta.dirname, '../../../..');
// 仓库里的 lab 只当模板，不带走装好的依赖和产物
const filter = (path: string) => !/[\\/](node_modules|dist)$|\.tsbuildinfo$/.test(path);
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

/** 课程仓库的锁文件分两段，第一段只记 pnpm 自己的版本 */
function pnpmRecord(): string {
  const text = readFileSync(join(repo, 'pnpm-lock.yaml'), 'utf8');
  const [record] = /^---\n[^]*?\n---\n/.exec(text) ?? [];
  if (!record?.includes('packageManagerDependencies:')) {
    throw new Error('课程仓库的 pnpm-lock.yaml 开头没有 pnpm 的版本记录，建不了实验工作区');
  }
  return record;
}

/** 把实验工作区的文件写进 root，不安装依赖，也不联网 */
export function createLab(root: string): void {
  cpSync(template, root, { recursive: true, filter });

  // 和课程仓库用同一个 pnpm 版本，命令输出才对得上。锁文件里也要有这个版本，
  // 否则 --frozen-lockfile 会认为锁文件过期
  const manifest = join(root, 'package.json');
  const { packageManager } = json(join(repo, 'package.json'));
  writeFileSync(manifest, `${JSON.stringify({ ...json(manifest), packageManager }, null, 2)}\n`);
  const lock = join(root, 'pnpm-lock.yaml');
  writeFileSync(lock, pnpmRecord() + readFileSync(lock, 'utf8'));

  // 改坏以后靠这份底稿还原
  for (const name of ['apps', 'packages', 'pnpm-lock.yaml']) {
    cpSync(join(root, name), join(root, '.base', name), { recursive: true });
  }
}
