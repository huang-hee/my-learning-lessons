import type { Lesson } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import type { Root } from 'mdast';
import { describe, expect, it } from 'vitest';
import { remarkSelfCheck } from '../plugins/remark-self-check.ts';
import {
  assertRemedialExists,
  normalizeRemedial,
  questionNumbersText,
  recordFirstAnswer,
  resultAnnouncement,
  selfCheckResult,
  type FirstAnswers,
  type SelfCheckQuestion,
} from '../theme/components/lesson/self-check-logic.ts';

const curriculum = loadCurriculum();
const ids = (items: { lesson: Lesson }[]) => items.map((item) => item.lesson.id);

const questions: SelfCheckQuestion[] = [
  { index: 0, number: 1, remedial: ['R.1'] },
  { index: 1, number: 2, remedial: ['R.2', 'R.1'] },
  { index: 2, number: 3, remedial: [] },
  { index: 3, number: 4, remedial: ['R.2'] },
];

describe('normalizeRemedial', () => {
  it('一个编号或数组都行，去空白、去重；不写时为空', () => {
    expect(normalizeRemedial('R.1')).toEqual(['R.1']);
    expect(normalizeRemedial([' R.1', 'R.2', 'R.1'])).toEqual(['R.1', 'R.2']);
    expect(normalizeRemedial(undefined)).toEqual([]);
  });

  it('写法不对时报错', () => {
    expect(() => normalizeRemedial(1)).toThrow(/remedial/);
    expect(() => normalizeRemedial(['R.1', ''])).toThrow(/remedial/);
  });
});

describe('编号不存在', () => {
  it('总表里没有的编号报错，列出全部错编号', () => {
    expect(() => assertRemedialExists(['R.1', 'R.99', 'X'], curriculum)).toThrow(
      /R\.99、X 不在课程总表里/,
    );
    expect(() => assertRemedialExists(['R.1', 'R.8'], curriculum)).not.toThrow();
  });
});

describe('判定以第一次作答为准', () => {
  it('已记过的题不再改：先错后对仍算错，先对后错仍算对', () => {
    let answers: FirstAnswers = {};
    answers = recordFirstAnswer(answers, 0, false);
    answers = recordFirstAnswer(answers, 0, true);
    answers = recordFirstAnswer(answers, 1, true);
    answers = recordFirstAnswer(answers, 1, false);
    expect(answers).toEqual({ 0: false, 1: true });
  });

  it('重做点对后补课清单不变', () => {
    const first = recordFirstAnswer({}, 0, false);
    const redo = recordFirstAnswer(first, 0, true);
    expect(redo).toBe(first);
  });
});

describe('补课清单', () => {
  it('没做完时显示进度，不算完成', () => {
    const result = selfCheckResult(questions, { 0: true }, curriculum);
    expect(result).toMatchObject({ total: 4, answered: 1, correct: 1, done: false });
    expect(resultAnnouncement(result)).toBe('');
  });

  it('同一节课对应的错题合成一条，按总表顺序，题号从小到大', () => {
    const result = selfCheckResult(
      questions,
      { 0: false, 1: false, 2: false, 3: false },
      curriculum,
    );
    expect(result).toMatchObject({ answered: 4, correct: 0, done: true });
    expect(ids(result.remedial)).toEqual(['R.1', 'R.2']);
    expect(result.remedial.map((item) => item.questions)).toEqual([
      [1, 2],
      [2, 4],
    ]);
    expect(result.remedial[0]?.lesson.title).toBe(
      curriculum.lessons.find((lesson) => lesson.id === 'R.1')?.title,
    );
    expect(questionNumbersText([2, 4])).toBe('第 2、4 题');
    expect(resultAnnouncement(result)).toBe('自测完成，答对 0 / 4 题，需要补 2 节课');
  });

  it('答错但没标补课的题只计入对错，不进清单', () => {
    const result = selfCheckResult(questions, { 0: true, 1: true, 2: false, 3: true }, curriculum);
    expect(result.correct).toBe(3);
    expect(result.remedial).toEqual([]);
  });

  it('全对时清单为空，提示可以跳过', () => {
    const result = selfCheckResult(questions, { 0: true, 1: true, 2: true, 3: true }, curriculum);
    expect(result).toMatchObject({ correct: 4, done: true, remedial: [] });
    expect(resultAnnouncement(result)).toBe('自测完成，答对 4 / 4 题，可以跳过按需补课');
  });

  it('重新自测清空全部作答后回到初始状态', () => {
    const done = selfCheckResult(questions, { 0: false, 1: true, 2: true, 3: true }, curriculum);
    expect(done.done).toBe(true);
    const restarted = selfCheckResult(questions, {}, curriculum);
    expect(restarted).toEqual({ total: 4, answered: 0, correct: 0, done: false, remedial: [] });
    // 清空后第一次作答重新生效
    expect(recordFirstAnswer({}, 0, true)).toEqual({ 0: true });
  });
});

// ---------- 构建时检查 ----------

const literal = (value: string) => ({ type: 'Literal', value });
const expression = (source: string, node: unknown) => ({
  type: 'mdxJsxAttributeValueExpression',
  value: source,
  data: { estree: { type: 'Program', body: [{ type: 'ExpressionStatement', expression: node }] } },
});
const quiz = (remedial?: unknown) => ({
  type: 'mdxJsxFlowElement',
  name: 'Quiz',
  attributes:
    remedial === undefined ? [] : [{ type: 'mdxJsxAttribute', name: 'remedial', value: remedial }],
  children: [],
  position: { start: { line: 3 } },
});
const selfCheck = (...children: unknown[]) => ({
  type: 'mdxJsxFlowElement',
  name: 'SelfCheck',
  attributes: [],
  children,
  position: { start: { line: 2 } },
});
const run = (...children: unknown[]) =>
  remarkSelfCheck({ curriculum })({ type: 'root', children } as unknown as Root, {
    path: 'docs/x.mdx',
  });

describe('remarkSelfCheck（构建时检查）', () => {
  it('编号都在总表里时通过：字符串与数组两种写法', () => {
    expect(() =>
      run(
        selfCheck(
          quiz('R.1'),
          quiz(
            expression("['R.2', 'R.3']", {
              type: 'ArrayExpression',
              elements: [literal('R.2'), literal('R.3')],
            }),
          ),
          quiz(),
        ),
      ),
    ).not.toThrow();
  });

  it('编号不存在时构建失败，并指出文件和行号', () => {
    expect(() => run(selfCheck(quiz('R.9')))).toThrow(
      /docs\/x\.mdx:3：补课编号 R\.9 不在课程总表里/,
    );
    expect(() =>
      run(
        selfCheck(
          quiz(
            expression("['R.1', 'R.42']", {
              type: 'ArrayExpression',
              elements: [literal('R.1'), literal('R.42')],
            }),
          ),
        ),
      ),
    ).toThrow(/R\.42/);
  });

  it('remedial 写成变量等算不出来的表达式时报错', () => {
    expect(() =>
      run(selfCheck(quiz(expression('ids', { type: 'Identifier', name: 'ids' })))),
    ).toThrow(/只能写字符串或字符串数组/);
  });

  it('SelfCheck 里没有题、或 Quiz 没有直接放在里面时报错', () => {
    expect(() => run(selfCheck())).toThrow(/至少要放一道 Quiz/);
    expect(() =>
      run(selfCheck(quiz('R.1'), { type: 'paragraph', children: [quiz('R.2')] })),
    ).toThrow(/要直接放在 SelfCheck 里/);
  });
});
