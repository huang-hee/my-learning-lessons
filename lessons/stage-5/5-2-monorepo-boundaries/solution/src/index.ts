import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outputDigest, readCache, taskKey } from './cache.ts';
import type { Cache } from './cache.ts';
import { planBuild } from './plan.ts';
import { assertBoundaries, readWorkspace } from './workspace.ts';

export interface BuildResult {
  name: string;
  status: 'built' | 'cached';
}

export function buildWorkspace(root: string): BuildResult[] {
  const packages = readWorkspace(root);
  assertBoundaries(packages);
  const graph = new Map([...packages].map(([name, pkg]) => [name, Object.keys(pkg.dependencies)]));
  const order = planBuild(graph);

  // region build
  const cacheDir = join(root, 'build');
  const cacheFile = join(cacheDir, 'cache.json');
  const previous = readCache(cacheFile);
  const next: Cache = {};

  const results = order.map((name): BuildResult => {
    const pkg = packages.get(name)!;
    const dependencies = [...graph.get(name)!].sort();
    const key = taskKey(
      root,
      pkg,
      dependencies.map((dependency) => next[dependency]!.key),
    );
    const current = outputDigest(pkg.dir);
    const saved = previous[name];

    if (saved?.key === key && current !== undefined && saved.output === current) {
      next[name] = saved;
      return { name, status: 'cached' };
    }

    execFileSync(process.execPath, ['--run', 'build'], { cwd: pkg.dir, timeout: 5000 });
    const output = outputDigest(pkg.dir);
    if (output === undefined) throw new Error(`${name} 未生成 dist/index.mjs`);
    next[name] = { key, output };
    return { name, status: 'built' };
  });

  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(next));
  return results;
  // endregion build
}
