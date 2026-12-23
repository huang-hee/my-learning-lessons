import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { planBatches } from '../src/batches.ts';
import {
  createOverlayTree,
  findOverlays,
  planOverlayBatches,
  type Overlay,
} from '../src/overlays.ts';

const LESSON = 'lessons/stage-5/5-3-x';
let root: string;

const write = (path: string, text = '') => {
  mkdirSync(join(root, dirname(path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const writeCases = (cases: object[], lesson = LESSON) =>
  write(`${lesson}/correct/cases.json`, JSON.stringify({ cases }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lint-overlays-'));
  for (const file of ['eslint.config.js', '.gitignore', 'package.json', 'tsconfig.base.json']) {
    write(file, file);
  }
  write('node_modules/eslint/package.json', '{}');
  write(`${LESSON}/node_modules/react/index.js`);
  write(`${LESSON}/tsconfig.json`, '{}');
  write(`${LESSON}/solution/src/a.ts`, 'reference a');
  write(`${LESSON}/solution/src/b.ts`, 'reference b');
  write(`${LESSON}/correct/table/src/a.ts`, 'table a');
  writeCases([
    { title: '只改几处', edits: [{ file: 'src/a.ts', find: 'a', replace: 'b' }] },
    { title: '换成表', files: 'table' },
  ]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('findOverlays', () => {
  it('correct/ 下的文件归到对应的写法，其余文件原样留下', () => {
    const own = `${LESSON}/correct/table/src/a.ts`;
    const { overlays, rest } = findOverlays(root, [own, `${LESSON}/solution/src/a.ts`]);
    expect(overlays).toEqual([{ lesson: LESSON, variant: 'table', edits: [], files: [own] }]);
    expect(rest).toEqual([`${LESSON}/solution/src/a.ts`]);
  });

  it('没被清单用到的目录、参考答案不在课程目录里的课叠加不了，留给漏检核对报出来', () => {
    const other = 'lessons/stage-2/2-20-y';
    writeCases([{ title: '换一种', files: 'v' }], other);
    const files = [
      `${other}/correct/v/a.ts`,
      `${LESSON}/correct/table-old/src/a.ts`,
      'lessons/stage-9/9-1-z/correct/v/a.ts',
    ];
    for (const file of files) write(file);
    const { overlays, rest } = findOverlays(root, files);
    expect(overlays).toEqual([]);
    expect(rest).toEqual(files);
    expect(planBatches(rest).flatMap((batch) => batch.files)).toEqual(
      expect.arrayContaining(files),
    );
  });
});

describe('planOverlayBatches', () => {
  const overlay = (lesson: string, variant: string): Overlay => ({
    lesson: `lessons/stage-5/${lesson}`,
    variant,
    edits: [],
    files: [`lessons/stage-5/${lesson}/correct/${variant}/src/a.ts`],
  });

  it('同一节课的几份写法不进同一批，一批不超过 budget 份，每个文件恰好属于一批', () => {
    const overlays = [
      overlay('5-1-a', 'x'),
      overlay('5-1-a', 'y'),
      overlay('5-2-b', 'x'),
      overlay('5-3-c', 'x'),
    ];
    const batches = planOverlayBatches(overlays, 2);
    expect(batches.map((batch) => batch.name)).toEqual([
      '其他正确写法（5-1-a/x、5-2-b/x）',
      '其他正确写法（5-1-a/y、5-3-c/x）',
    ]);
    expect(batches[0]!.targets).toEqual([
      'lessons/stage-5/5-1-a/solution/src/a.ts',
      'lessons/stage-5/5-2-b/solution/src/a.ts',
    ]);
    expect(batches.flatMap((batch) => batch.files).sort()).toEqual(
      overlays.flatMap((item) => item.files).sort(),
    );
  });
});

describe('createOverlayTree', () => {
  const plan = (files = [`${LESSON}/correct/table/src/a.ts`]) => findOverlays(root, files).overlays;

  it('按仓库的目录结构放一份课程，solution/ 是叠加后的内容，依赖用链接指回，用完删除', () => {
    const tree = createOverlayTree(root, plan());
    const read = (path: string) => readFileSync(join(tree.root, path), 'utf8');
    try {
      expect(read(`${LESSON}/solution/src/a.ts`)).toBe('table a');
      expect(read(`${LESSON}/solution/src/b.ts`)).toBe('reference b');
      expect(read('eslint.config.js')).toBe('eslint.config.js');
      expect(existsSync(join(tree.root, LESSON, 'tsconfig.json'))).toBe(true);
      expect(existsSync(join(tree.root, LESSON, 'node_modules/react/index.js'))).toBe(true);
      expect(existsSync(join(tree.root, 'node_modules/eslint/package.json'))).toBe(true);
      expect(existsSync(join(tree.root, LESSON, 'correct'))).toBe(false);
      expect(tree.toSource(`${LESSON}/solution/src/a.ts`)).toBe(`${LESSON}/correct/table/src/a.ts`);
    } finally {
      tree.dispose();
    }
    expect(existsSync(tree.root)).toBe(false);
    expect(existsSync(join(root, LESSON, 'node_modules/react/index.js'))).toBe(true);
  });

  it('同一份写法的 edits 只改参考答案的其他文件，要检查的文件保持原样', () => {
    writeCases([
      {
        title: '换成表，另改两处',
        files: './table/',
        edits: [
          { file: 'src/a.ts', find: 'table', replace: 'map' },
          { file: 'src/b.ts', find: 'reference', replace: 'edited' },
        ],
      },
    ]);
    const tree = createOverlayTree(root, plan());
    try {
      expect(readFileSync(join(tree.root, LESSON, 'solution/src/a.ts'), 'utf8')).toBe('table a');
      expect(readFileSync(join(tree.root, LESSON, 'solution/src/b.ts'), 'utf8')).toBe('edited b');
    } finally {
      tree.dispose();
    }
  });

  it('--fix 改过的内容写回 correct/，参考答案不动', () => {
    const tree = createOverlayTree(root, plan());
    try {
      writeFileSync(join(tree.root, LESSON, 'solution/src/a.ts'), 'fixed a');
      tree.writeBack();
    } finally {
      tree.dispose();
    }
    expect(readFileSync(join(root, LESSON, 'correct/table/src/a.ts'), 'utf8')).toBe('fixed a');
    expect(readFileSync(join(root, LESSON, 'solution/src/a.ts'), 'utf8')).toBe('reference a');
  });
});
