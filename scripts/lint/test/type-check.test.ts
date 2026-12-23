import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Overlay } from '../src/overlays.ts';
import { checkOverlayTypes, parseTypeErrors, writeTypeCheckConfig } from '../src/type-check.ts';

const LESSON = 'lessons/stage-5/5-3-x';
const overlay: Overlay = { lesson: LESSON, variant: 'table', edits: [], files: [] };
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lint-types-'));
  mkdirSync(join(root, LESSON, 'solution/src'), { recursive: true });
  writeFileSync(join(root, LESSON, 'tsconfig.json'), '{}');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('parseTypeErrors', () => {
  it('取出位置、错误码和说明，缩进的行并进上一条', () => {
    const output = [
      'solution/src/a.ts(3,15): error TS2345: 类型对不上',
      "  Type 'unknown' is not assignable",
      'solution/src/b.tsx(1,2): error TS1294: 语法不允许',
      '',
    ].join('\n');
    expect(parseTypeErrors(output)).toEqual([
      {
        file: 'solution/src/a.ts',
        line: 3,
        column: 15,
        code: 'TS2345',
        message: "类型对不上\n      Type 'unknown' is not assignable",
      },
      { file: 'solution/src/b.tsx', line: 1, column: 2, code: 'TS1294', message: '语法不允许' },
    ]);
  });
});

describe('writeTypeCheckConfig', () => {
  it('沿用课程的 tsconfig，只查参考答案目录；参考答案自带 tsconfig 时用它的', () => {
    const path = writeTypeCheckConfig(root, overlay);
    expect(JSON.parse(readFileSync(join(root, path), 'utf8'))).toEqual({
      extends: './tsconfig.json',
      include: ['solution'],
    });
    writeFileSync(join(root, LESSON, 'solution/tsconfig.json'), '{}');
    expect(writeTypeCheckConfig(root, overlay)).toBe(`${LESSON}/solution/tsconfig.json`);
  });
});

describe('checkOverlayTypes', () => {
  const tree = () => ({
    root,
    toSource: (path: string) =>
      path === `${LESSON}/solution/src/a.ts` ? `${LESSON}/correct/table/src/a.ts` : path,
  });

  it('错误指到 correct/ 下的原文件；出在没被替换的文件里时写明是叠加哪一份之后', async () => {
    const output = [
      `${LESSON}/solution/src/a.ts(1,1): error TS1: 甲`,
      `${LESSON}/solution/src/b.ts(2,2): error TS2: 乙`,
    ].join('\n');
    const problems = await checkOverlayTypes(tree(), overlay, () =>
      Promise.resolve({ code: 2, output }),
    );
    expect(problems.map(({ file, line, message }) => [file, line, message])).toEqual([
      [`${LESSON}/correct/table/src/a.ts`, 1, '甲'],
      [`${LESSON}/solution/src/b.ts`, 2, '叠加 correct/table 后：乙'],
    ]);
  });

  it('通过时没有问题；tsc 没跑起来时抛错，不当成通过', async () => {
    const run = (code: number | null, output: string) => () => Promise.resolve({ code, output });
    await expect(checkOverlayTypes(tree(), overlay, run(0, ''))).resolves.toEqual([]);
    await expect(
      checkOverlayTypes(tree(), overlay, run(1, 'error TS5083: Cannot read file')),
    ).rejects.toThrow('correct/table 的类型检查没能完成');
  });
});
