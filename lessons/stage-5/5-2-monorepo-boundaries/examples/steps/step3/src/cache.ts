import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkspacePackage } from './workspace.ts';

export interface CacheEntry {
  key: string;
  output: string;
}

export type Cache = Record<string, CacheEntry>;

// region key
export function taskKey(
  root: string,
  pkg: WorkspacePackage,
  dependencyKeys: readonly string[],
): string {
  const globalFiles = ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'copy-entry.mjs'];
  const localFiles = globSync(['package.json', 'src/**/*.mjs', 'build.mjs'], {
    cwd: pkg.dir,
  }).sort();
  const inputs = (dir: string, files: string[]) =>
    files.map((file) => [file, readFileSync(join(dir, file), 'utf8')]);

  return createHash('sha256')
    .update(
      JSON.stringify([
        process.version,
        inputs(root, globalFiles),
        inputs(pkg.dir, localFiles),
        dependencyKeys,
      ]),
    )
    .digest('hex');
}
// endregion key

export function outputDigest(dir: string): string | undefined {
  const file = join(dir, 'dist/index.mjs');
  return existsSync(file)
    ? createHash('sha256').update(readFileSync(file)).digest('hex')
    : undefined;
}

export function readCache(path: string): Cache {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, 'utf8');
  try {
    const cache = JSON.parse(text) as Cache | null;
    return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}
