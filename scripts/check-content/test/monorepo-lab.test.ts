import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAll } from 'js-yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLab } from '../../../lessons/stage-5/5-2-monorepo-boundaries/examples/lab-files.ts';

/**
 * 5.2 的实验工作区用 --frozen-lockfile 安装，锁文件和 package.json 对不上就建不起来。
 * 真正安装要联网，这里只核对两边写的是不是同一套版本。
 */
type Specifiers = Record<string, { specifier: string; version: string }>;
interface Lock {
  catalogs?: { default: Specifiers };
  importers: Record<string, Record<string, Specifiers>>;
}
type Manifest = Record<string, unknown> & { packageManager?: string };

const fields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
let root: string;
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const manifest = (dir: string) => JSON.parse(read(join(dir, 'package.json'))) as Manifest;
const wanted = (specifiers: Specifiers = {}) =>
  Object.fromEntries(Object.entries(specifiers).map(([name, { specifier }]) => [name, specifier]));

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'mll-lab-files-'));
  createLab(root);
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('5.2 的实验工作区', () => {
  it('锁文件记录的 pnpm 版本就是 package.json 写的那个', () => {
    const [record] = loadAll(read('pnpm-lock.yaml')) as Lock[];
    const pnpm = record?.importers['.']?.['packageManagerDependencies']?.['pnpm'];
    expect(`pnpm@${pnpm?.specifier}`).toBe(manifest('.').packageManager?.split('+')[0]);
    expect(pnpm?.version).toBe(pnpm?.specifier);
  });

  it('每个包声明的依赖和 catalog 里的版本，都和锁文件一致', () => {
    const lock = (loadAll(read('pnpm-lock.yaml')) as Lock[])[1]!;
    const [workspace] = loadAll(read('pnpm-workspace.yaml')) as { catalog: object }[];
    expect(wanted(lock.catalogs?.default)).toEqual(workspace!.catalog);
    for (const [dir, importer] of Object.entries(lock.importers)) {
      for (const field of fields) {
        expect(wanted(importer[field]), `${dir} 的 ${field}`).toEqual(manifest(dir)[field] ?? {});
      }
    }
  });

  it('还原用的底稿带着同一份锁文件', () => {
    expect(read('.base/pnpm-lock.yaml')).toBe(read('pnpm-lock.yaml'));
  });
});
