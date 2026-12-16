import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertNoLearnerErrors,
  assertTypeResult,
  checkTypes,
  formatFailure,
  lineOf,
  type TypeAssertion,
} from '../src/types/index.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function learner(code: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'lesson-kit-types-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
  const file = join(dir, 'narrow.ts');
  writeFileSync(file, code);
  return file;
}

const assertions: TypeAssertion[] = [
  {
    requirement: 'isString 能把 unknown 收窄成 string',
    expect: 'compiles',
    code: [
      "import { isString } from 'learner';",
      'declare const value: unknown;',
      'if (isString(value)) {',
      '  const text: string = value;',
      '  void text;',
      '}',
    ].join('\n'),
  },
  {
    requirement: 'isString 只接受一个参数',
    expect: 'error',
    line: 2,
    errorIncludes: 'Expected 1 arguments',
    code: "import { isString } from 'learner';\nisString('a', 'b');",
  },
];

describe('checkTypes', () => {
  it('正确的写法：两种断言都成立，没有学习者文件自身的错误', () => {
    const file = learner(
      'export function isString(value: unknown): value is string {\n  return typeof value === "string";\n}\n',
    );
    const report = checkTypes({ learnerFile: file, assertions });
    expect(report.learnerErrors).toEqual([]);
    expect(report.results.map((result) => result.passed)).toEqual([true, true]);
    expect(() => assertNoLearnerErrors(report)).not.toThrow();
  });

  it('类型写得太宽：应当能通过的不通过，给出三段说明和断言代码里的行号', () => {
    const file = learner(
      'export function isString(value: unknown, ...rest: unknown[]): boolean {\n  void rest;\n  return typeof value === "string";\n}\n',
    );
    const [compiles, errors] = checkTypes({ learnerFile: file, assertions }).results;
    expect(compiles).toMatchObject({ passed: false, expected: '没有类型错误' });
    expect(compiles?.actual).toMatch(/^第 4 行：/);
    expect(errors).toMatchObject({ passed: false, actual: '没有报错，能通过类型检查' });
    expect(formatFailure(errors!).split('\n').slice(1)).toEqual([
      '期望：类型检查报错',
      '实际：没有报错，能通过类型检查',
    ]);
    expect(() => assertTypeResult(errors!)).toThrow('期望：类型检查报错');
  });

  it('学习者文件自身的类型错误单独报出，带文件和行号', () => {
    const file = learner(
      'export function isString(value: unknown): value is string {\n  const n: number = "x";\n  return typeof value === "string";\n}\n',
    );
    const report = checkTypes({ learnerFile: file, assertions });
    expect(report.learnerErrors).toHaveLength(1);
    expect(report.learnerErrors[0]).toMatchObject({ file: 'narrow.ts', line: 2 });
    expect(() => assertNoLearnerErrors(report)).toThrow(/narrow\.ts 第 2 行/);
  });

  it('报错但不是要求的那种时不通过', () => {
    const file = learner(
      'export function isString(value: unknown): value is string {\n  return typeof value === "string";\n}\n',
    );
    const [result] = checkTypes({
      learnerFile: file,
      assertions: [
        {
          requirement: '要求特定的报错',
          expect: 'error',
          line: 2,
          errorIncludes: '不会出现的文字',
          code: "import { isString } from 'learner';\nisString();",
        },
      ],
    }).results;
    expect(result).toMatchObject({ passed: false, expected: '报错信息包含「不会出现的文字」' });
  });

  it('学习者漏了导出时，两种断言都判为不通过，说明写「没有导出 X」', () => {
    const file = learner('export {};\n');
    const results = checkTypes({ learnerFile: file, assertions }).results;
    expect(results.map((result) => result.passed)).toEqual([false, false]);
    expect(results[1]).toMatchObject({
      message: '你的文件没有导出 isString',
      actual: '没有导出 isString',
    });
  });

  it('错误出现在别的行时，「应当报错」的断言不通过', () => {
    const file = learner(
      'export function isString(value: unknown): value is string {\n  return typeof value === "string";\n}\n',
    );
    const code = "import { isString } from 'learner';\nconst n: number = 'x';\nisString('a');";
    const [result] = checkTypes({
      learnerFile: file,
      assertions: [
        {
          requirement: '第 3 行应当报错',
          expect: 'error',
          line: lineOf(code, "isString('a')"),
          code,
        },
      ],
    }).results;
    expect(result).toMatchObject({ passed: false, expected: '类型检查报错' });
    expect(result?.actual).toMatch(/^报错的不是要求的那一处：第 2 行/);
  });

  it('断言代码自身写错（语法错误、找不到名字）时直接抛错，不当成「报错了」', () => {
    const file = learner(
      'export function isString(value: unknown): value is string {\n  return typeof value === "string";\n}\n',
    );
    for (const code of [
      "import { isString } from 'learner';\nisString(undefinedValue);",
      "import { isString } from 'learner';\nisString('a', 'b'",
    ]) {
      expect(() =>
        checkTypes({
          learnerFile: file,
          assertions: [{ requirement: '写错的断言', expect: 'error', line: 2, code }],
        }),
      ).toThrow(/代码自身有错误/);
    }
  });

  it('断言用命名空间导入或默认导入引用学习者文件时直接抛错', () => {
    const file = learner(
      'export function isString(value: unknown): value is string {\n  return typeof value === "string";\n}\n',
    );
    for (const code of [
      "import * as L from 'learner';\nL.isStr('a');",
      "import L from 'learner';\nvoid L;",
      "import 'learner';",
    ]) {
      expect(() =>
        checkTypes({
          learnerFile: file,
          assertions: [{ requirement: '导入写法不对', expect: 'error', line: 2, code }],
        }),
      ).toThrow(/要用具名导入/);
    }
  });
});
