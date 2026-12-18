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

export function assertBoundaries(packages: ReadonlyMap<string, WorkspacePackage>): void {
  // 先允许所有声明，下一步在这里加入分层规则。
  void packages;
}
