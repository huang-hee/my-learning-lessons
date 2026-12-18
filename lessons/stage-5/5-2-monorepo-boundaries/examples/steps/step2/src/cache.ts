import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkspacePackage } from './workspace.ts';

export interface CacheEntry {
  key: string;
  output: string;
}

export type Cache = Record<string, CacheEntry>;

export function taskKey(
  root: string,
  pkg: WorkspacePackage,
  dependencyKeys: readonly string[],
): string {
  void root;
  void pkg;
  void dependencyKeys;
  return '';
}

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
