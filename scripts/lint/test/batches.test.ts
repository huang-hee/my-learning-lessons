import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterByPaths, listRepoFiles, planBatches } from '../src/batches.ts';

const files = [
  'eslint.config.js',
  'lessons/stage-1/1-1-a/src/a.ts',
  'lessons/stage-1/1-2-b/src/b.ts',
  'lessons/stage-1/1-3-c/tests/c.test.ts',
  'lessons/stage-1/stray.ts',
  'lessons/remedial/r-1-x/src/x.ts',
  'packages/kit/src/index.ts',
  'site/theme/index.tsx',
  'tools/new-dir/thing.ts',
];

describe('planBatches', () => {
  it('每个文件恰好属于一批；课程按阶段、按 tsconfig 份数凑批，新出现的顶层目录自动成批', () => {
    // 1-1-a、1-2-b 各一份 tsconfig，凑成一批；1-3-c 有三份，超出预算，单独一批
    const tsconfigs = [
      'lessons/stage-1/1-1-a/tsconfig.json',
      'lessons/stage-1/1-2-b/tsconfig.json',
      'lessons/stage-1/1-3-c/tsconfig.json',
      'lessons/stage-1/1-3-c/dev/tsconfig.json',
      'lessons/stage-1/1-3-c/tests/tsconfig.json',
    ];
    const batches = planBatches(files, tsconfigs, 2);
    expect(batches.map((batch) => batch.name)).toEqual([
      '根目录',
      'lessons/stage-1',
      'packages',
      'site',
      'tools',
      'lessons/remedial（r-1-x）',
      'lessons/stage-1（1-1-a、1-2-b）',
      'lessons/stage-1（1-3-c）',
    ]);
    const assigned = batches.flatMap((batch) => batch.files).sort();
    expect(assigned).toEqual([...files].sort());
    expect(
      batches.find((batch) => batch.name === 'lessons/stage-1（1-1-a、1-2-b）')?.targets,
    ).toEqual(['lessons/stage-1/1-1-a', 'lessons/stage-1/1-2-b']);
  });

  it('直接放在 lessons/ 根下的文件也逐个交给 ESLint，不会把整棵课程目录再检查一遍', () => {
    const batches = planBatches(['lessons/x.ts', 'lessons/stage-1/1-1-a/src/a.ts']);
    expect(batches.find((batch) => batch.name === 'lessons')?.targets).toEqual(['lessons/x.ts']);
    expect(batches.flatMap((batch) => batch.targets)).not.toContain('lessons');
  });

  it('lessons/ 下不属于任何一节课的文件按文件本身交给 ESLint，不会把整个阶段目录拉进来', () => {
    const stray = planBatches(files).find((batch) => batch.name === 'lessons/stage-1');
    expect(stray?.targets).toEqual(['lessons/stage-1/stray.ts']);
  });
});

describe('filterByPaths', () => {
  it('只保留指定路径下的文件；路径写法宽松', () => {
    expect(filterByPaths(files, ['./lessons/stage-1/1-1-a/', 'site'])).toEqual([
      'lessons/stage-1/1-1-a/src/a.ts',
      'site/theme/index.tsx',
    ]);
    expect(filterByPaths(files, [])).toEqual(files);
  });
});

describe('listRepoFiles', () => {
  it('不在 git 仓库里时退回到遍历目录，跳过 .gitignore 里列出的目录', () => {
    const root = mkdtempSync(join(tmpdir(), 'lint-walk-'));
    try {
      const write = (path: string) => {
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), '');
      };
      writeFileSync(
        join(root, '.gitignore'),
        'node_modules/\nworkspace/\nsite/doc_build/\n*.log\n',
      );
      for (const path of [
        'eslint.config.js',
        'lessons/stage-1/1-1-a/tsconfig.json',
        'lessons/stage-1/1-1-a/src/a.ts',
        'lessons/stage-1/1-1-a/node_modules/x/index.js',
        'workspace/1.1/a.ts',
        'site/doc_build/app.js',
        'site/theme/index.tsx',
      ]) {
        write(path);
      }
      const { lint, tsconfigs } = listRepoFiles(root);
      expect(lint).toEqual([
        'eslint.config.js',
        'lessons/stage-1/1-1-a/src/a.ts',
        'site/theme/index.tsx',
      ]);
      expect(tsconfigs).toEqual(['lessons/stage-1/1-1-a/tsconfig.json']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
