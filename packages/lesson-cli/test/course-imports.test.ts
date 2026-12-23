import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const IMPORT = /import\s*\{([^}]*)\}\s*from\s*'([^']*packages\/lesson-cli\/src\/[^']+)'/g;

/** 课程的判题脚本直接引用判题工具的源码。脚本是 .mjs，类型检查管不到，改名或移走时在这里发现。 */
const imports = globSync('{lessons,projects}/**/*.mjs', {
  cwd: ROOT,
  exclude: (path) => /(?:^|\/)(?:node_modules|target|dist)(?:\/|$)/.test(String(path)),
}).flatMap((file) =>
  [...readFileSync(join(ROOT, file), 'utf8').matchAll(IMPORT)].map(([, names = '', from = '']) => ({
    file,
    names: names
      .split(',')
      .map((name) => name.trim().split(/\s+as\s+/)[0] ?? '')
      .filter(Boolean),
    from,
  })),
);

it('能找到引用判题工具的课程脚本', () => {
  expect(imports.length).toBeGreaterThan(0);
});

it.each(imports)('$file 从 $from 导入的名字都在', async ({ file, names, from }) => {
  const module = (await import(resolve(ROOT, dirname(file), from))) as Record<string, unknown>;
  expect(names.filter((name) => module[name] === undefined)).toEqual([]);
});
