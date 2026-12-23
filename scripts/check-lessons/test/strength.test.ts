import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { JudgeOutcome, LessonLocation } from '@mll/lesson-cli';
import { afterEach, describe, expect, it } from 'vitest';
import { ruleVerdict } from '../src/check.ts';
import { checkCorrectCases, checkTrivial, checkWrongCases } from '../src/strength.ts';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SOLUTION = `export function add(a: number, b: number): number {
  return a + b;
}
`;
const STARTER = `export function add(a: number, b: number): number {
  throw new Error('还没写');
}
`;

/** 一节最小的课：实现 add，判题有「求和」「可交换」「文件存在」三条要求 */
function makeLesson(files: Record<string, string> = {}): LessonLocation {
  const lessonDir = mkdtempSync(join(tmpdir(), 'strength-'));
  roots.push(lessonDir);
  const all = {
    'starter/add.ts': STARTER,
    'solution/add.ts': SOLUTION,
    'tests/a.ts': '',
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(lessonDir, path)), { recursive: true });
    writeFileSync(join(lessonDir, path), content);
  }
  return {
    lesson: { id: '1.1' },
    lessonDir,
    starterDir: join(lessonDir, 'starter'),
    solutionDir: join(lessonDir, 'solution'),
    testsDir: join(lessonDir, 'tests'),
  } as unknown as LessonLocation;
}

function outcome(passed: Record<string, boolean>): JudgeOutcome {
  const results = Object.entries(passed).map(([name, ok]) =>
    ok ? { name, passed: true } : { name, passed: false, message: '不对' },
  );
  const ok = results.every((result) => result.passed);
  return { kind: 'completed', commandExitCode: ok ? 0 : 1, output: '', results };
}

/** 假判题：真的加载被测代码来判。weak 是写得太松的判题，只看文件在不在 */
const judging =
  (weak = false) =>
  async (_: LessonLocation, dir: string): Promise<JudgeOutcome> => {
    const path = join(dir, 'add.ts');
    const { add } = (await import(path)) as {
      add: (a: number, b: number) => unknown;
    };
    const attempt = (check: () => boolean) => {
      try {
        return weak || check();
      } catch {
        return false;
      }
    };
    return outcome({
      求和: attempt(() => add(2, 5) === 7),
      可交换: attempt(() => add(1, 2) === 3 && add(2, 1) === 3),
      文件存在: existsSync(path),
    });
  };

const passedAll = outcome({ 求和: true, 可交换: true, 文件存在: true });
const cases = (...list: object[]) => ({ 'wrong/cases.json': JSON.stringify({ cases: list }) });
const MISTAKE = {
  mistake: '把加写成减',
  edits: [{ file: 'add.ts', find: 'a + b', replace: 'a - b' }],
  fails: ['求和'],
};
const SHORTCUT = {
  shortcut: '写死输出',
  edits: [{ file: 'add.ts', find: 'return a + b;', replace: 'return 3;' }],
  fails: ['求和'],
};
const withFailure = (details: object): JudgeOutcome => ({
  kind: 'completed',
  commandExitCode: 1,
  output: '',
  results: [
    { name: '求和', passed: false, ...details },
    { name: '可交换', passed: true },
    { name: '文件存在', passed: true },
  ],
});
const TITLES = ['把加写成减', '忘了返回'];

describe('checkTrivial', () => {
  it('判题检验了行为时，空实现通不过', async () => {
    const location = makeLesson();
    const starter = await judging()(location, location.starterDir);
    const result = await checkTrivial(location, starter, judging());
    expect(result.problems).toEqual([]);
    expect(result.summary).toBe('起始代码满足 1 条，空实现满足 1 条');
  });

  it('判题太松时报出，并列出没检验学习者代码的要求', async () => {
    const location = makeLesson();
    const result = await checkTrivial(location, passedAll, judging(true));
    const text = result.problems.join('\n');
    expect(text).toContain('起始代码什么都没改，就满足了 3 条里的 3 条，最多 1 条');
    expect(text).toContain('1 个函数都换成空实现，就满足了 3 条里的 3 条');
    expect(text).toContain('✓ 求和');
  });
});

describe('checkWrongCases', () => {
  const run = (location: LessonLocation, weak = false) =>
    checkWrongCases(location, passedAll, TITLES, judging(weak));

  it('每份错误实现都让声明的要求不满足时通过，不改动参考答案', async () => {
    const location = makeLesson(cases(MISTAKE, SHORTCUT));
    const result = await run(location);
    expect(result).toEqual({ rule: '错误实现', problems: [], summary: '2 份都判为不通过' });
    expect(readFileSync(join(location.solutionDir, 'add.ts'), 'utf8')).toBe(SOLUTION);
  });

  it('判题放过了错误实现时，说明是哪一份、放过了哪条要求', async () => {
    const { problems } = await run(makeLesson(cases(MISTAKE, SHORTCUT)), true);
    expect(problems).toEqual([
      '「把加写成减」应当让这些要求不满足，判题却放过了：求和。全部要求都满足了',
      '「写死输出」应当让这些要求不满足，判题却放过了：求和。全部要求都满足了',
    ]);
  });

  it.each<[string, JudgeOutcome, string]>([
    [
      '声明的要求没有跑到',
      withFailure({ skipped: true, message: '测试进程没有跑到这一条', actual: '退出码是 1' }),
      '「求和」没有跑到（测试进程没有跑到这一条：退出码是 1）',
    ],
    [
      '声明的要求因为电脑的问题失败',
      withFailure({ message: '抛出了异常', actual: 'IOException: Too many open files in system' }),
      '「求和」失败是因为电脑的问题',
    ],
    [
      '整次判题是环境问题',
      { kind: 'no-report', reason: '磁盘满了', output: '', environment: true },
      '磁盘满了',
    ],
  ])('%s时，不当作判题判出了错误', async (_, outcome, expected) => {
    const location = makeLesson(cases(MISTAKE, SHORTCUT));
    const { problems } = await checkWrongCases(location, passedAll, TITLES, () =>
      Promise.resolve(outcome),
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('结果不可信，要重跑');
    expect(problems[0]).toContain(expected);
  });

  it('可以用整个文件替换，文件放在 wrong/ 下', async () => {
    const whole = { shortcut: '空壳', files: 'empty', fails: ['求和'] };
    const location = makeLesson({
      ...cases(MISTAKE, whole),
      'wrong/empty/add.ts': 'export function add() {}\n',
    });
    expect((await run(location)).problems).toEqual([]);
  });

  it('没有清单时说明要写什么', async () => {
    expect((await run(makeLesson())).problems[0]).toContain('没有 wrong/cases.json');
  });

  it.each([
    ['只有常见错误，没有投机写法', [MISTAKE], '至少要有 1 份 shortcut'],
    [
      '标题不在课文的常见错误里',
      [{ ...MISTAKE, mistake: '别的' }, SHORTCUT],
      '「别的」不是课文「常见错误」里的标题',
    ],
    [
      '参考答案改过，原文对不上',
      [{ ...MISTAKE, edits: [{ file: 'add.ts', find: 'x + y', replace: '' }] }, SHORTCUT],
      '要替换的原文出现了 0 次，应恰好 1 次',
    ],
    ['要求名写错', [{ ...MISTAKE, fails: ['求积'] }, SHORTCUT], '判题没有的要求：求积'],
    ['没写应当不满足的要求', [{ ...MISTAKE, fails: [] }, SHORTCUT], '要写 fails'],
    ['指到目录外面', [{ ...MISTAKE, files: '../solution' }, SHORTCUT], '目录名'],
    [
      '声明编译不过，实际能编译',
      [{ ...MISTAKE, fails: undefined, expect: 'compile-error' }, SHORTCUT],
      '实际通过了编译',
    ],
  ])('%s时报出', async (_, list, message) => {
    const { problems } = await run(makeLesson(cases(...list)));
    expect(problems.join('\n')).toContain(message);
  });

  it('编译不过的写法不能冒充「判不过」，除非声明了 compile-error', async () => {
    const broken: JudgeOutcome = {
      kind: 'completed',
      commandExitCode: 1,
      output: '',
      results: [{ name: '判题测试没能运行', passed: false, loadFailed: true, message: '语法错误' }],
    };
    const check = (item: object) =>
      checkWrongCases(makeLesson(cases(item, SHORTCUT)), passedAll, TITLES, (_, dir) =>
        readFileSync(join(dir, 'add.ts'), 'utf8').includes('a - b')
          ? Promise.resolve(broken)
          : judging()(_, dir),
      );
    expect((await check(MISTAKE)).problems[0]).toContain('没有通过编译或加载');
    const declared = { mistake: MISTAKE.mistake, edits: MISTAKE.edits, expect: 'compile-error' };
    expect((await check(declared)).problems).toEqual([]);
  });

  it('临时副本用完就删', async () => {
    const seen: string[] = [];
    const location = makeLesson(cases(MISTAKE, SHORTCUT));
    await checkWrongCases(location, passedAll, TITLES, (_, dir) => {
      seen.push(dir);
      return judging()(_, dir);
    });
    expect(seen).toHaveLength(2);
    expect(seen.some((dir) => existsSync(dir))).toBe(false);
  });
});

describe('checkCorrectCases', () => {
  const correct = (...list: object[]) => ({
    'correct/cases.json': JSON.stringify({ cases: list }),
  });
  const SWAPPED = {
    title: '换个顺序相加',
    edits: [{ file: 'add.ts', find: 'a + b', replace: 'b + a' }],
  };

  it('没有清单的课不检查', async () => {
    expect(await checkCorrectCases(makeLesson(), judging())).toBeUndefined();
  });

  it('每份都满足全部要求时通过；可以用整个文件替换', async () => {
    const location = makeLesson({
      ...correct(SWAPPED, { title: '箭头函数', files: 'arrow' }),
      'correct/arrow/add.ts': 'export const add = (a: number, b: number) => a - -b;\n',
    });
    expect(await checkCorrectCases(location, judging())).toEqual({
      rule: '其他正确写法',
      problems: [],
      summary: '2 份都满足全部要求',
    });
    expect(readFileSync(join(location.solutionDir, 'add.ts'), 'utf8')).toBe(SOLUTION);
  });

  it('判题把正确写法判了不通过时，列出是哪几条', async () => {
    const strict = () => Promise.resolve(withFailure({ message: '源码里没有 a + b' }));
    const result = await checkCorrectCases(makeLesson(correct(SWAPPED)), strict);
    expect(result?.problems).toEqual([
      '「换个顺序相加」是正确的写法，判题却判了不通过。改判题，只检查行为：',
      '  ✗ 求和：源码里没有 a + b',
    ]);
  });

  it('清单写错、原文对不上时说明是哪一份', async () => {
    const location = makeLesson({
      ...correct(
        { ...SWAPPED, fails: ['求和'] },
        { title: '改没了的原文', edits: [{ file: 'add.ts', find: 'zzz', replace: 'y' }] },
      ),
      'correct/unused/add.ts': '',
    });
    const text = (await checkCorrectCases(location, judging()))?.problems.join('\n');
    expect(text).toContain('第 1 份有不认识的字段「fails」');
    expect(text).toContain('correct/unused/ 没有被 cases.json 用到');
    expect(text).toContain('「改没了的原文」没能运行：add.ts 里要替换的原文出现了 0 次');
  });
});

describe('ruleVerdict', () => {
  const failing = { rule: '错误实现' as const, summary: '', problems: ['没有 wrong/cases.json'] };
  const exempt = new Map([
    ['1.1', { rules: new Set(['错误实现']), reason: '旧课', until: '修改时' }],
  ]);

  it('清单里的课只警告，其他课失败，达标后要从清单删掉', () => {
    expect(ruleVerdict(failing, '1.1', exempt)).toMatchObject({
      ok: true,
      warnings: ['没有 wrong/cases.json'],
    });
    expect(ruleVerdict(failing, '1.2', exempt).ok).toBe(false);
    const stale = ruleVerdict({ ...failing, problems: [] }, '1.1', exempt);
    expect(stale.ok).toBe(false);
    expect(stale.summary).toContain('删掉 1.1 的「错误实现」');
  });
});
