import { afterEach, test } from 'vitest';
import {
  check,
  checkAll,
  createHarness,
  deltaText,
  load,
  near,
  parseMetrics,
  pick,
  USERS,
  type Harness,
  type Sample,
} from './support.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const FORMAT_REQUIREMENT = '指标按 Prometheus 文本格式输出计数器和直方图，能从分桶估算 P95';

test(FORMAT_REQUIREMENT, async () => {
  const { createRegistry } = await load.metrics();
  const registry = createRegistry();
  const jobs = registry.counter('jobs_total', '处理过的任务数');
  jobs.inc({ queue: 'mail', status: 'ok' });
  jobs.inc({ status: 'ok', queue: 'mail' }, 2); // 标签顺序不同，还是同一条序列
  const tricky = 'say "hi"\\now\n';
  jobs.inc({ queue: tricky, status: 'ok' });
  const durations = registry.histogram('job_duration_seconds', '任务耗时', [0.1, 0.5, 1]);
  for (const value of [0.05, 0.1, 0.3, 0.7, 2]) durations.observe(value, { queue: 'mail' });
  const text = registry.render();
  const { samples, types, broken, order } = parseMetrics(text);

  const problems: string[] = [];
  if (broken.length > 0) problems.push(`有 ${broken.length} 行不符合格式，第一行是：${broken[0]}`);
  if (types.get('jobs_total') !== 'counter') problems.push('缺少「# TYPE jobs_total counter」');
  if (types.get('job_duration_seconds') !== 'histogram') {
    problems.push('缺少「# TYPE job_duration_seconds histogram」');
  }
  // TYPE 在样本之前，同一个指标的行挨在一起
  for (const name of ['jobs_total', 'job_duration_seconds']) {
    const mine = order
      .map((entry, i) => ({ entry, i }))
      .filter(
        ({ entry }) =>
          entry === `TYPE ${name}` || entry.replace(/_(bucket|sum|count)$/, '') === name,
      );
    const indexes = mine.map(({ i }) => i);
    if (mine[0]?.entry !== `TYPE ${name}`) problems.push(`${name} 的 TYPE 行要写在它的样本之前`);
    if (indexes.some((value, i) => i > 0 && value !== indexes[i - 1]! + 1)) {
      problems.push(`${name} 的各行没有挨在一起`);
    }
  }
  const mail = pick(samples, 'jobs_total', { queue: 'mail', status: 'ok' });
  if (mail.length !== 1 || mail[0]!.value !== 3) {
    problems.push(
      `jobs_total{queue="mail",status="ok"} 应该只有一条、值为 3（标签顺序不同也是同一条），实际 ${mail.length === 0 ? '没有这条序列' : mail.map((s) => s.value).join('、')}`,
    );
  }
  if (pick(samples, 'jobs_total', { queue: tricky }).length !== 1) {
    problems.push('标签值里的双引号、反斜杠、换行没有转义成 \\"、\\\\、\\n');
  }
  const bucket = (le: string) =>
    pick(samples, 'job_duration_seconds_bucket', { queue: 'mail' }).find(
      (s) =>
        s.labels['le'] !== undefined &&
        (s.labels['le'] === le || Number(s.labels['le']) === Number(le)),
    )?.value;
  const want: [string, number][] = [
    ['0.1', 2],
    ['0.5', 3],
    ['1', 4],
    ['+Inf', 5],
  ];
  const got = want.map(([le]) => `le=${le}：${bucket(le) ?? '没有'}`).join('，');
  if (want.some(([le, count]) => bucket(le) !== count)) {
    problems.push(
      `观测 0.05、0.1、0.3、0.7、2 之后，桶应该是累计的 le=0.1：2，le=0.5：3，le=1：4，le=+Inf：5，实际 ${got}`,
    );
  }
  const sum = pick(samples, 'job_duration_seconds_sum', { queue: 'mail' })[0]?.value;
  const count = pick(samples, 'job_duration_seconds_count', { queue: 'mail' })[0]?.value;
  if (sum === undefined || !near(sum, 3.15))
    problems.push(`_sum 应该是 3.15（五个值之和），实际 ${sum ?? '没有'}`);
  if (count !== 5) problems.push(`_count 应该是 5（一共观测了 5 次），实际 ${count ?? '没有'}`);

  // 分位数：60 个 0.05、30 个 0.3、10 个 0.7
  const spread = registry.histogram('spread_seconds', '分位数', [0.1, 0.5, 1]);
  for (let i = 0; i < 100; i += 1) spread.observe(i < 60 ? 0.05 : i < 90 ? 0.3 : 0.7);
  const p95 = spread.quantile(0.95);
  const p50 = spread.quantile(0.5);
  if (!near(p95, 0.75)) {
    problems.push(
      `60 个 0.05、30 个 0.3、10 个 0.7 时，P95 应该在 (0.5, 1] 这个桶里插值得到 0.75，实际 ${p95}`,
    );
  }
  if (!near(p50, 0.1 * (50 / 60))) {
    problems.push(`同样的数据，P50 应该在第一个桶 [0, 0.1] 里插值得到 0.0833…，实际 ${p50}`);
  }
  const outlier = registry.histogram('outlier_seconds', '超出所有桶', [0.1, 0.5, 1]);
  const empty = outlier.quantile(0.5);
  outlier.observe(5);
  if (outlier.quantile(0.99) !== 1) {
    problems.push(
      `样本比所有上界都大时，只知道它超过了 1，P99 应该返回最大的上界 1，实际 ${outlier.quantile(0.99)}`,
    );
  }
  if (!Number.isNaN(empty)) problems.push(`还没有样本时应该返回 NaN，实际 ${empty}`);
  checkAll(problems, '计数器和直方图按 Prometheus 文本格式输出；分位数按桶插值估算');
});

/** 依次发几轮请求，返回每轮的回复文字和分了几段 */
async function runTurns(
  h: Harness,
  turns: { user: number; session: string; toolFails?: boolean }[],
) {
  const results: { text: string; chunks: number }[] = [];
  for (const turn of turns) {
    h.tool.fail = turn.toolFails ?? false;
    const response = await h.reply({ session: turn.session, user: turn.user });
    check(response.status === 200, '请求应该成功，才能检查指标。', '200', String(response.status));
    results.push({
      text: deltaText(response.body),
      chunks: response.body.split('event: delta').length - 1,
    });
  }
  h.tool.fail = false;
  return results;
}

function noMetricsYet(samples: Sample[]): boolean {
  return !samples.some((s) => s.name.startsWith('agent_turn_duration_seconds'));
}

test('首字时间和总耗时分开记录，另记每秒字数、token 用量和工具调用结果', async () => {
  harness = await createHarness();
  const h = harness;
  const turns = await runTurns(h, [
    { user: 0, session: 'ses_m1' },
    { user: 0, session: 'ses_m2', toolFails: true },
  ]);
  const { samples } = parseMetrics(h.registry.render());
  check(
    !noMetricsYet(samples),
    `/metrics 里还没有 agent_turn_duration_seconds：先满足「${FORMAT_REQUIREMENT}」。`,
    'agent_turn_duration_seconds 的样本',
    '没有',
  );
  const model = { model: 'fake-model' };
  const value = (name: string, labels: Record<string, string> = model) =>
    pick(samples, name, labels).reduce((sum, s) => sum + s.value, 0);
  // 假时钟下每一步花的时间：读历史 30、模型想 50、首字 120、每段间隔 100、写消息 30（毫秒）
  const ttft = 0.03 + 0.05 + 0.12;
  const totals = turns.map(({ chunks }) => ttft + (chunks - 1) * 0.1 + 0.03);
  const speeds = turns.map(({ text, chunks }) => text.length / ((chunks - 1) * 0.1));
  const outputTokens = turns.reduce((sum, { text }) => sum + 12 + text.length, 0);

  const problems: string[] = [];
  const expectHistogram = (name: string, wantCount: number, wantSum: number, meaning: string) => {
    const count = value(`${name}_count`);
    const sum = value(`${name}_sum`);
    if (count !== wantCount || !near(sum, wantSum)) {
      problems.push(
        `${name}（${meaning}）应该记了 ${wantCount} 次、合计 ${wantSum.toFixed(3)}，实际 ${count} 次、合计 ${sum.toFixed(3)}`,
      );
    }
  };
  expectHistogram(
    'agent_time_to_first_token_seconds',
    2,
    ttft * 2,
    '每轮 0.2 秒：读历史、模型想、首字',
  );
  expectHistogram(
    'agent_turn_duration_seconds',
    2,
    totals[0]! + totals[1]!,
    '每轮到最后一段发完、存好',
  );
  expectHistogram(
    'agent_output_chars_per_second',
    2,
    speeds[0]! + speeds[1]!,
    '第一段到最后一段之间每秒的字数',
  );
  const output = value('agent_tokens_total', { ...model, kind: 'output' });
  const input = value('agent_tokens_total', { ...model, kind: 'input' });
  if (output !== outputTokens) {
    problems.push(
      `agent_tokens_total{kind="output"} 应该是 ${outputTokens}（两轮、每轮两次模型调用的输出之和），实际 ${output}`,
    );
  }
  if (!(input > 0)) problems.push(`agent_tokens_total{kind="input"} 应该大于 0，实际 ${input}`);
  const ok = value('agent_tool_calls_total', { tool: 'search', outcome: 'ok' });
  const failed = value('agent_tool_calls_total', { tool: 'search', outcome: 'error' });
  if (ok !== 1 || failed !== 1) {
    problems.push(
      `agent_tool_calls_total 应该是 outcome="ok" 1 次、outcome="error" 1 次，实际 ${ok} 次和 ${failed} 次`,
    );
  }
  if (value('agent_tool_duration_seconds_count', { tool: 'search' }) !== 2) {
    problems.push('agent_tool_duration_seconds{tool="search"} 应该记了 2 次');
  }
  checkAll(
    problems,
    '每轮的首字时间、总耗时、每秒字数各记一次；token 按输入输出分开累加；工具调用按结果分开计数',
  );
});

test('指标的标签里没有用户编号、会话编号这类越来越多的值', async () => {
  harness = await createHarness();
  const h = harness;
  await runTurns(h, [{ user: 0, session: 'ses_c0' }]);
  const once = parseMetrics(h.registry.render()).samples;
  check(
    !noMetricsYet(once),
    `/metrics 里还没有 agent_turn_duration_seconds：先满足「${FORMAT_REQUIREMENT}」。`,
    'agent_turn_duration_seconds 的样本',
    '没有',
  );
  await runTurns(
    h,
    USERS.slice(1, 7).map((_, i) => ({ user: i + 1, session: `ses_c${i + 1}` })),
  );
  const after = parseMetrics(h.registry.render()).samples;
  const problems: string[] = [];
  const ids = new Set([
    ...USERS.map((u) => u.id),
    ...Array.from({ length: 7 }, (_, i) => `ses_c${i}`),
  ]);
  const leaking = new Map<string, Set<string>>();
  for (const sample of after) {
    for (const [label, labelValue] of Object.entries(sample.labels)) {
      if (ids.has(labelValue) || /ses_c\d|usr_\d/.test(labelValue)) {
        const set = leaking.get(sample.name.replace(/_(bucket|sum|count)$/, '')) ?? new Set();
        set.add(label);
        leaking.set(sample.name.replace(/_(bucket|sum|count)$/, ''), set);
      }
    }
  }
  for (const [name, labels] of leaking) {
    problems.push(`${name} 的标签 ${[...labels].join('、')} 用了用户编号或会话编号`);
  }
  if (after.length !== once.length) {
    problems.push(
      `1 个用户、1 个会话时 /metrics 有 ${once.length} 行样本，7 个用户、7 个会话时变成了 ${after.length} 行：每来一个新用户就多出一批序列`,
    );
  }
  checkAll(problems, '用户、会话再多，序列的条数也不变；标签值里没有用户编号和会话编号');
});
