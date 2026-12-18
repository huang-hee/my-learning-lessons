import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface WorkspacePackage {
  name: string;
  dir: string;
  dependencies: Record<string, string>;
}

interface PackageManifest {
  name: string;
  dependencies?: Record<string, string>;
}

export function readWorkspace(root: string): Map<string, WorkspacePackage> {
  const dir = join(root, 'packages');
  const packages = new Map<string, WorkspacePackage>();
  for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!item.isDirectory()) continue;
    const packageDir = join(dir, item.name);
    const manifest = JSON.parse(
      readFileSync(join(packageDir, 'package.json'), 'utf8'),
    ) as PackageManifest;
    if (packages.has(manifest.name)) throw new Error(`包名重复：${manifest.name}`);
    packages.set(manifest.name, {
      name: manifest.name,
      dir: packageDir,
      dependencies: manifest.dependencies ?? {},
    });
  }
  return packages;
}

// region boundary
export function assertBoundaries(packages: ReadonlyMap<string, WorkspacePackage>): void {
  const allowed = new Map([
    ['@desk/policy', []],
    ['@desk/workbench', ['@desk/policy']],
    ['@desk/audit', []],
  ]);

  for (const { name, dependencies } of packages.values()) {
    const allowedDependencies = allowed.get(name);
    if (!allowedDependencies) throw new Error(`没有为 ${name} 定义依赖规则`);
    for (const [dependency, range] of Object.entries(dependencies)) {
      if (!allowedDependencies.includes(dependency)) {
        throw new Error(`禁止依赖：${name} → ${dependency}`);
      }
      if (range !== 'workspace:*') {
        throw new Error(`${name} 对 ${dependency} 必须声明 workspace:*`);
      }
    }
  }
}
// endregion boundary
