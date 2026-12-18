import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type { Question, Review } from '../solution/src/bank-types.ts';
import type * as Module from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { selectQuestions, showPrompt, reviewAnswer } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof Module;

const example: Question = {
  id: 18,
  topic: 'deploy',
  title: '确认端口',
  scenario: '入口返回 502',
  evidence: '连接被拒',
  answer: '先确认监听',
  pitfall: '用运行状态代替请求',
  followUp: '如何复测？',
  followUpAnswer: '重放入口请求',
  retry: '练习从 TCP 到 HTTP',
};

function display(value: unknown): string {
  return inspect(value, { compact: true, breakLength: Infinity, customInspect: false });
}

function assertResult(action: string, expected: unknown, run: () => unknown): void {
  let actual: unknown;
  try {
    actual = run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : display(error);
    throw new Error(`${action}\n期望：${display(expected)}\n实际：抛出异常（${reason}）`, {
      cause: error,
    });
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${action}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

test('按方向和起始题号选题，包含起始题', () => {
  const bank = [
    { ...example, id: 2, topic: 'python' },
    { ...example, id: 3, topic: 'python' },
    { ...example, id: 4, topic: 'rag' },
    { ...example, id: 5, topic: 'python' },
  ] satisfies Question[];
  assertResult('从第 3 题继续练 Python，请同时检查方向和起始题号', [3, 5], () =>
    selectQuestions(bank, 'python', 3).map(({ id }) => id),
  );
});

test('按题号顺序输出，保留题库原顺序', () => {
  const bank = Object.freeze([example, { ...example, id: 16 }]);
  assertResult('传入乱序题库，请先复制或筛选再排序', { order: [16, 18], bank: [18, 16] }, () => ({
    order: selectQuestions(bank, 'deploy', 1).map(({ id }) => id),
    bank: bank.map(({ id }) => id),
  }));
});

test('作答前只展示题号、题名、情境和证据', () => {
  assertResult(
    '生成待答卡片，请显式选择要展示的字段',
    {
      keys: ['evidence', 'id', 'scenario', 'title'],
      contents: [18, '确认端口', '入口返回 502', '连接被拒'],
    },
    () => {
      const prompt = showPrompt(example);
      return {
        keys: Object.keys(prompt).sort(),
        contents: [prompt.id, prompt.title, prompt.scenario, prompt.evidence],
      };
    },
  );
});

test('复盘原样保留这次答题记录', () => {
  const spoken = '  我先看第一个失败点。 这次记录里 TCP 被拒。  ';
  assertResult(
    '生成复盘，请保留本次原话的全部内容，包括首尾空白',
    spoken,
    () =>
      reviewAnswer(example, {
        spoken,
        checked: { evidence: true, mechanism: true, boundary: true },
      }).spoken,
  );
});

test('复盘列出未覆盖的项目，并给出本题的重答动作', () => {
  const gaps: Review['missing'][] = [
    ['boundary', 'evidence'],
    ['evidence'],
    ['mechanism'],
    ['boundary'],
    ['evidence', 'mechanism'],
    ['boundary', 'mechanism'],
    ['boundary', 'evidence', 'mechanism'],
  ];
  const labels = { evidence: '证据', mechanism: '因果', boundary: '边界' };
  for (const expectedMissing of gaps) {
    assertResult(
      `自评还欠缺${expectedMissing.map((key) => labels[key]).join('、')}，请列出缺口并给出本题的重答动作`,
      { missing: expectedMissing.toSorted(), recommendation: example.retry },
      () => {
        const { missing, recommendation } = reviewAnswer(example, {
          spoken: '进程不一定在监听',
          checked: {
            evidence: !expectedMissing.includes('evidence'),
            mechanism: !expectedMissing.includes('mechanism'),
            boundary: !expectedMissing.includes('boundary'),
          },
        });
        return { missing: missing.toSorted(), recommendation };
      },
    );
  }
});

test('证据、因果和边界均覆盖时进入同题追问', () => {
  assertResult(
    '完成三项自评后进入追问，请使用当前题的追问',
    { missing: [], recommendation: example.followUp },
    () => {
      const { missing, recommendation } = reviewAnswer(example, {
        spoken: '教材示例回答',
        checked: { evidence: true, mechanism: true, boundary: true },
      });
      return { missing, recommendation };
    },
  );
});
