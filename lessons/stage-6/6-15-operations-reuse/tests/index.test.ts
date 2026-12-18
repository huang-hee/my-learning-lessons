import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual, types } from 'node:util';
import { test } from 'vitest';
import type * as Agent from '../solution/src/agent.ts';
import type { AgentTemplate, Decision, ReplayCase, Run } from '../solution/src/contracts.ts';
import type * as Feedback from '../solution/src/feedback.ts';
import type * as Releases from '../solution/src/releases.ts';
import type * as Templates from '../solution/src/templates.ts';
import { evidence, exception, lodgingEvidence, ordinary, v1 } from '../solution/src/templates.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { runAgent } = (await import(join(target, 'src', 'agent.ts'))) as typeof Agent;
const { routeFeedback, toReplayCase } = (await import(
  join(target, 'src', 'feedback.ts')
)) as typeof Feedback;
const { promote, rollback, templateFor } = (await import(
  join(target, 'src', 'releases.ts')
)) as typeof Releases;
const { v2 } = (await import(join(target, 'src', 'templates.ts'))) as typeof Templates;

const draft = { kind: 'draft', citation: lodgingEvidence } as const;
const review = { kind: 'review', reason: 'exception', queue: v1.reviewQueue } as const;
const stable = { ...v1, version: 'stable-0' };
const patched: AgentTemplate = {
  ...v1,
  version: 'candidate',
  rules: v1.rules.map((rule) => ({
    ...rule,
    exceptionTerms: [...rule.exceptionTerms, '指定酒店'],
  })),
};
const confirmed: Feedback.ConfirmedException = {
  report: {
    id: 'F-17',
    kind: 'missed-exception',
    observed: { templateVersion: v1.version, decision: draft },
  },
  request: exception,
};
const baseline: readonly ReplayCase[] = [{ id: 'ordinary', request: ordinary, expected: draft }];

function display(value: unknown): string {
  return inspect(value, { breakLength: Infinity, compact: true, customInspect: false, depth: 5 });
}

function check(actual: unknown, expected: unknown, hint: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${hint}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

async function attempt<T>(hint: string, expected: unknown, run: () => T): Promise<T> {
  try {
    const result = run();
    if (types.isPromise(result)) {
      await result;
      throw new Error('返回了 Promise，此函数应同步返回结果');
    }
    return result;
  } catch (error) {
    const reason = display(error instanceof Error ? error.message : error);
    throw new Error(`${hint}\n期望：${display(expected)}\n实际：执行时抛错（${reason}）`, {
      cause: error,
    });
  }
}

async function verify(hint: string, expected: unknown, run: () => unknown): Promise<void> {
  check(await attempt(hint, expected, run), expected, hint);
}

async function verifyDecision(hint: string, expected: Decision, run: () => Run): Promise<void> {
  const result = await attempt(hint, expected, run);
  check(result?.decision, expected, hint);
}

test('草稿只使用配置指定的库、文档、版本和条款', async () => {
  const decoys = [
    { ...lodgingEvidence, library: 'finance', excerpt: '财务库同名条款' },
    { ...lodgingEvidence, document: 'other-policy', excerpt: '同版本的其他制度' },
    { ...lodgingEvidence, clause: 'TRAVEL-08', excerpt: '同文档的其他条款' },
  ];
  await verifyDecision(
    '普通住宿请求混入错库、错文档、错条款与历史版，按完整定位取当前摘录。',
    draft,
    () => runAgent(v1, ordinary, [...decoys, ...evidence]),
  );

  const rail = {
    library: 'travel',
    document: 'transport-policy',
    revision: 1,
    clause: 'TRANSPORT-02',
    excerpt: '高铁只可报销二等座。',
  };
  const transport = {
    ...v1,
    version: 'rail-1',
    rules: [{ topic: 'rail', citation: rail, exceptionTerms: [] }],
  };
  await verify(
    '高铁模板换了主题与版本，使用新配置和对应证据产出草稿。',
    { templateVersion: 'rail-1', decision: { kind: 'draft', citation: rail } },
    () =>
      runAgent(transport, { ...ordinary, topic: 'rail', question: '高铁能报哪种座位？' }, [rail]),
  );
});

test('超范围、越权、缺证和冲突都交给人工', async () => {
  const scenarios = [
    ['unknown-topic', { ...ordinary, topic: 'flights' }, evidence, '没有业务规则'],
    ['forbidden', { ...ordinary, allowedLibraries: ['finance'] }, evidence, '可读库不包含 travel'],
    ['missing', ordinary, evidence.filter((item) => item !== lodgingEvidence), '没有现行条款'],
    ['missing', ordinary, [{ ...lodgingEvidence, excerpt: '  ' }], '现行条款的摘录为空'],
    [
      'conflict',
      ordinary,
      [...evidence, { ...lodgingEvidence, excerpt: '不同的住宿金额' }],
      '同一定位出现不同摘录',
    ],
    ['conflict', ordinary, [...evidence, { ...lodgingEvidence }], '同一定位和摘录出现两次'],
  ] as const;
  for (const [reason, request, sources, situation] of scenarios) {
    await verifyDecision(
      `${situation}，按 ${reason} 转给人工队列并省略证据原文。`,
      { kind: 'review', reason, queue: v1.reviewQueue },
      () => runAgent(v1, request, sources),
    );
  }
});

test('模板识别已有的例外并说明转人工原因', async () => {
  await verifyDecision('问句包含「超标」，按模板已有的例外规则交给差旅制度值班。', review, () =>
    runAgent(v1, { ...ordinary, question: '这个金额超标了怎么办？' }, evidence),
  );
});

test('四类反馈各自到达负责处理的队列', async () => {
  const routes = {
    access: 'access-owner',
    evidence: 'policy-owner',
    'missed-exception': 'template-owner',
    training: 'trainer',
  } as const;
  for (const kind of Object.keys(routes) as (keyof typeof routes)[]) {
    await verify(`反馈类别是 ${kind}，核对这类工单接手人的映射。`, routes[kind], () =>
      routeFeedback({ ...confirmed.report, kind }),
    );
  }
});

test('已确认的漏转人工反馈生成独立的回归预期', async () => {
  await verify(
    '例外问句曾产出草稿，按人工判定生成带原因和队列的回归预期。',
    { id: 'F-17', request: exception, expected: review },
    () => toReplayCase(confirmed, v1.reviewQueue),
  );
  for (const report of [
    { ...confirmed.report, kind: 'training' } as const,
    { ...confirmed.report, observed: { ...confirmed.report.observed, decision: review } },
  ]) {
    await verify('工单属于培训，或原结果已经转人工，跳过漏转人工回归的生成。', undefined, () =>
      toReplayCase({ ...confirmed, report }, v1.reviewQueue),
    );
  }
});

test('反馈或基线未复跑通过时禁止切换试点', async () => {
  const scenarios = [
    [
      { ...v1, version: 'unchanged' },
      confirmed,
      baseline,
      ['F-17'],
      '原规则漏转 F-17，复跑候选版的指定酒店用例',
    ],
    [
      { ...patched, rules: [] },
      confirmed,
      baseline,
      ['ordinary', 'F-17'],
      '候选规则为空，复跑普通草稿和 F-17 两条预期',
    ],
    [patched, confirmed, [], ['missing-baseline'], '基线为空，检查其中是否有普通草稿用例'],
    [
      patched,
      { ...confirmed, request: { ...ordinary, topic: 'flights' } },
      baseline,
      ['feedback-not-reproduced'],
      '脱敏问句换了业务主题，先在试点版重放原草稿',
    ],
    [
      patched,
      {
        ...confirmed,
        report: {
          ...confirmed.report,
          observed: { ...confirmed.report.observed, templateVersion: stable.version },
        },
      },
      baseline,
      ['feedback-not-reproduced'],
      'F-17 记录来自常规版，核对反馈记录是否来自当前试点版',
    ],
    [
      { ...patched, version: v1.version },
      confirmed,
      baseline,
      ['candidate-version'],
      '候选撞了当前试点版本，检查它是否与保留版本重复',
    ],
    [
      { ...patched, id: 'another-template' },
      confirmed,
      baseline,
      ['candidate-version'],
      '候选属于其他模板，核对候选与当前试点的模板 ID',
    ],
  ] as const;
  for (const [candidate, feedback, cases, failures, hint] of scenarios) {
    const result = await attempt(`${hint}。`, failures, () =>
      promote({ stable, pilot: v1 }, candidate, feedback, cases, evidence),
    );
    check(result?.failures, failures, `${hint}，记录具体的发布拦截原因。`);
    check(
      { ...result.release, previous: result.release?.previous },
      { stable, pilot: v1, previous: undefined },
      `${hint}，保留原版指针。`,
    );
  }
});

test('回归通过后只切换试点并能回到上一版', async () => {
  const result = await attempt('激活一版通过回归的候选，试点切换到候选版。', [], () =>
    promote({ stable, pilot: v1 }, patched, confirmed, baseline, evidence),
  );
  check(result?.failures, [], '基线和 F-17 均符合预期，检查是否有发布失败项。');
  const { release } = result;
  await verify('候选通过回归后，试点读取候选版本。', patched, () => templateFor(release, 'pilot'));
  await verify('候选通过回归后，常规组继续读取原稳定版。', stable, () =>
    templateFor(release, 'stable'),
  );

  const expected = { stable, pilot: v1, previous: undefined };
  const hint = '回退时试点恢复到上次试点版，常规组保留稳定版，并清空回退指针。';
  const restored = await attempt(hint, expected, () => rollback(release));
  check({ ...restored, previous: restored?.previous }, expected, hint);
});

test('改版后指定酒店转人工且普通草稿仍引用现行制度', async () => {
  await verifyDecision('试点旧版重现 F-17，指定酒店问法仍误出普通草稿。', draft, () =>
    runAgent(v1, exception, evidence),
  );
  await verifyDecision('候选版遇到指定酒店，按例外转交人工。', review, () =>
    runAgent(v2, exception, evidence),
  );
  await verifyDecision('候选版遇到普通住宿问法，沿用现行条款、原文和金额。', draft, () =>
    runAgent(v2, ordinary, evidence),
  );
});
