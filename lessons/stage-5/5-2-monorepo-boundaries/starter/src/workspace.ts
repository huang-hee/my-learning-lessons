import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface WorkspacePackage {
  name: string;
  dir: string;
  dependencies: Record<string, string>;
}

type DependencyField =
  'dependencies' | 'devDependencies' | 'peerDependencies' | 'optionalDependencies';
type PackageManifest = { name: string } & Partial<Record<DependencyField, Record<string, string>>>;

function internalDependencies(manifest: PackageManifest): Record<string, string> {
  return manifest.dependencies ?? {};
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
      dependencies: internalDependencies(manifest),
    });
  }
  return packages;
}

export function assertBoundaries(packages: ReadonlyMap<string, WorkspacePackage>): void {
  // 先允许所有声明，下一步在这里加入分层规则。
  void packages;
}
