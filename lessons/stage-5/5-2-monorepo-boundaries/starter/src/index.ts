import { execFileSync } from 'node:child_process';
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

  return order.map((name): BuildResult => {
    const pkg = packages.get(name)!;
    execFileSync(process.execPath, ['--run', 'build'], { cwd: pkg.dir, timeout: 5000 });
    return { name, status: 'built' };
  });
}
