import { join } from 'node:path';
import { inspect, isDeepStrictEqual, types } from 'node:util';
import { test } from 'vitest';
import type * as Submission from '../solution/src/index.ts';
import {
  createLab,
  readSource,
  type Action,
  type Probe,
  type Scenario,
} from '../solution/src/lab.ts';

const target = process.env.LESSON_TARGET ?? join(import.meta.dirname, '../solution');
const { summarize, chooseAction, verify } = (await import(
  join(target, 'src/index.ts')
)) as typeof Submission;

function display(value: unknown) {
  return inspect(value, { customInspect: false, breakLength: Infinity, depth: 3 });
}

async function check<T>(
  scene: string,
  expected: unknown,
  compute: () => T,
  read: (result: T) => unknown = (result) => result,
) {
  let actual: unknown;
  try {
    const result = compute();
    if (types.isPromise(result)) {
      await result;
      actual = '调用返回了 Promise，演练需要直接返回结果';
    } else {
      actual = read(result);
    }
  } catch (error) {
    throw new Error(`发生了什么：${scene}\n期望：${display(expected)}\n实际：调用时抛出异常`, {
      cause: error,
    });
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`发生了什么：${scene}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

test('指标按探针组统计请求数与失败数', async () => {
  const lab = createLab('rollout');
  const window = [...lab.replay(), lab.probe('travel-canary')];
  await check(
    '灰度探针发了两次，稳定差旅和财务各发一次',
    {
      'travel-primary': [1, 0],
      'travel-canary': [2, 2],
      'finance-primary': [1, 0],
    },
    () => summarize(window),
    (map) =>
      Object.fromEntries(
        Object.entries(map).map(([sample, row]) => [sample, [row.requests, row.serverErrors]]),
      ),
  );
  await check(
    '空窗口没有采到任何探针样本',
    { 是分组映射: true, 自有键: [] },
    () => summarize([]),
    (map) => {
      const isRecord =
        typeof map === 'object' &&
        map !== null &&
        Object.prototype.toString.call(map) === '[object Object]';
      return { 是分组映射: isRecord, 自有键: isRecord ? Reflect.ownKeys(map) : null };
    },
  );
});

test('指标单独统计过期证据和转人工', async () => {
  const stale = createLab('stale-cache').replay();
  const deadline = createLab('deadline');
  const failed = deadline.probe('travel-primary');
  deadline.mitigate('evidence-only');
  const manual = deadline.replay();
  await check(
    '两个差旅 200 都引用同库旧版本，财务引用是当前版本',
    [1, 1, 0],
    () => summarize(stale),
    (map) => stale.map(({ sample }) => map[sample]?.stale),
  );
  await check(
    '转人工后只有两个差旅 200 标记为人工，财务仍生成草稿',
    [1, 1, 0],
    () => summarize(manual),
    (map) => manual.map(({ sample }) => map[sample]?.manual),
  );
  await check(
    '差旅请求的 504 本身不计作过期引用',
    0,
    () => summarize([failed]),
    (map) => map[failed.sample]?.stale,
  );
  await check(
    '差旅 504 没有引用，即使标记为人工，两项都不计数',
    [0, 0],
    () => summarize([{ ...failed, mode: 'manual' }]),
    (map) => [map[failed.sample]?.stale, map[failed.sample]?.manual],
  );

  const current = manual[0]!;
  const mismatches = [
    ['差旅 200 的版本正确，但金额不符', { ...current.expected, limit: 500 }],
    ['差旅 200 没有引用', null],
    ['差旅 200 的版本和金额正确，但引用来自财务库', { ...current.expected, library: 'finance' }],
  ] as const;
  for (const [scene, citation] of mismatches) {
    await check(
      scene,
      1,
      () => summarize([{ ...current, citation }]),
      (map) => map[current.sample]?.stale,
    );
  }
});

const incidentChecks = [
  ['灰度独有的模板错误应回退', 'rollout', 'rollback'],
  ['差旅两组都遇到生成超时应转人工', 'deadline', 'evidence-only'],
  ['差旅两组引到旧版本应刷新差旅缓存', 'stale-cache', 'refresh-travel-cache'],
] as const;

for (const [requirement, scenario, action] of incidentChecks) {
  test(requirement, async () => {
    const lab = createLab(scenario);
    const window = [...lab.replay(), ...lab.replay()].reverse();
    await check('倒序读取两轮业务探针日志', action, () => chooseAction(window));
  });
}

test('证据不够或互相冲突时保留继续取证', async () => {
  const window = createLab('rollout').replay();
  const deadline = createLab('deadline').replay();
  const stale = createLab('stale-cache').replay();
  await check('先确认完整且一致的窗口可以识别灰度故障', 'rollback', () => chooseAction(window));

  const cases: [string, Probe[]][] = [
    ['灰度缺模板，但窗口缺少财务对照', window.slice(0, 2)],
    ['同一探针组混有灰度故障和差旅生成超时两轮证据', [...window, ...deadline]],
    ['灰度返回 500，但日志没有缺模板的信号', window.map((row) => ({ ...row, signal: 'ok' }))],
    ['本轮还没有采到任何探针样本', []],
    [
      '差旅两组金额不符，但引用版本和当前版本一致',
      stale.map((row) =>
        row.sample === 'finance-primary'
          ? row
          : { ...row, citation: { ...row.expected, limit: -1 } },
      ),
    ],
    [
      '差旅两组引用的版本号偏低，但来自财务库',
      stale.map((row) =>
        row.sample === 'finance-primary' ? row : { ...row, citation: readSource('finance') },
      ),
    ],
    [
      '差旅两组均为 504，但日志没有生成超时的信号',
      deadline.map((row) => ({ ...row, signal: 'ok' })),
    ],
  ];
  for (const [scene, rows] of cases) {
    await check(scene, null, () => chooseAction(rows));
  }
});

function mitigation(scenario: Scenario, action: Action) {
  const lab = createLab(scenario);
  const before = lab.replay();
  lab.mitigate(action);
  return { before, after: lab.replay() };
}

test('止血后用三组新样本验证实际恢复', async () => {
  for (const [, scenario, action] of incidentChecks) {
    const { before, after } = mitigation(scenario, action);
    await check(`重放 ${scenario} 的处置前探针`, false, () => verify(action, before));
    await check(`重放 ${scenario} 的处置后探针`, true, () => verify(action, [...after].reverse()));
    await check(`重放 ${scenario} 时缺少财务对照`, false, () => verify(action, after.slice(0, 2)));
  }
});

test('复查能拦下旧引用、错误模式和未回退的灰度', async () => {
  const cache = mitigation('stale-cache', 'refresh-travel-cache');
  const deadline = mitigation('deadline', 'evidence-only');
  const rollout = createLab('rollout').replay();
  await check('三组新鲜引用和结果模式一致时应通过', true, () =>
    verify('refresh-travel-cache', cache.after),
  );
  const wrongAction = createLab('rollout');
  wrongAction.mitigate('refresh-travel-cache');

  const cases: [string, Action, Probe[]][] = [
    ['全是 200，但差旅仍拿到旧引用', 'refresh-travel-cache', cache.before],
    [
      '差旅复查的版本和库正确，但只改金额为 500 元',
      'refresh-travel-cache',
      cache.after.map((row) =>
        row.sample === 'travel-primary'
          ? { ...row, citation: { ...row.expected, limit: 500 } }
          : row,
      ),
    ],
    [
      '差旅复查的版本和金额正确，但只改引用库为财务库',
      'refresh-travel-cache',
      cache.after.map((row) =>
        row.sample === 'travel-primary'
          ? { ...row, citation: { ...row.expected, library: 'finance' } }
          : row,
      ),
    ],
    [
      '同组两轮探针，较早一轮还有过期引用',
      'refresh-travel-cache',
      [...cache.before, ...cache.after],
    ],
    [
      '差旅返回了证据，但错误标记为草稿',
      'evidence-only',
      deadline.after.map((row) => ({ ...row, mode: 'draft' })),
    ],
    [
      '财务也被错误地切到人工',
      'evidence-only',
      deadline.after.map((row) => ({ ...row, mode: 'manual' })),
    ],
    [
      '灰度仍在接收探针，请求结果被改成了 200',
      'rollback',
      rollout.map((row) => ({
        ...row,
        status: 200,
        citation: row.expected,
        mode: 'draft',
      })),
    ],
    ['误刷新缓存仍会留下灰度 500', 'rollback', wrongAction.replay()],
  ];
  for (const [scene, action, rows] of cases) {
    await check(scene, false, () => verify(action, rows));
  }
});
