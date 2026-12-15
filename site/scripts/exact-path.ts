// GitHub Pages 跑在区分大小写的文件系统上，macOS 默认不区分：逐段比对真实文件名，本地与线上结果一致
import { readdirSync, statSync, type Stats } from 'node:fs';
import path from 'node:path';

/** 目录 → 目录里的真实文件名；批量检查时传入同一个缓存，避免重复读目录 */
export type DirCache = Map<string, Set<string> | null>;

function namesIn(dir: string, cache?: DirCache): Set<string> | null {
  const cached = cache?.get(dir);
  if (cached !== undefined) return cached;
  let names: Set<string> | null;
  try {
    names = new Set(readdirSync(dir));
  } catch {
    names = null;
  }
  cache?.set(dir, names);
  return names;
}

/** relative 相对 root 的每一段都与真实文件名完全一致时返回 stat，否则返回 undefined */
export function statExact(root: string, relative: string, cache?: DirCache): Stats | undefined {
  let current = root;
  for (const segment of relative.split(/[\\/]+/)) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..' || !namesIn(current, cache)?.has(segment)) return undefined;
    current = path.join(current, segment);
  }
  try {
    return statSync(current);
  } catch {
    return undefined;
  }
}
