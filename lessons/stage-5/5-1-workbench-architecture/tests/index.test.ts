import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import type { Plan, Saved, View } from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { ownerOf, restore, accepts, documentPath } = (await import(
  join(target, 'src/index.ts')
)) as typeof Module;

function check(actual: unknown, expected: unknown, hint: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${hint}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual)}`);
  }
}

const current: View = { account: 'xin', runId: 'run_24', visit: 4 };
const saved: Saved = {
  account: current.account,
  runId: current.runId,
  through: 13,
  entries: ['已接收', '等待确认'],
};
const empty = { rows: [], events: '/v1/runs/run_24/events?after=0' };

function attempt<T>(action: string, expected: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${action}\n期望：${expected}\n实际：提前抛错（${reason}）`, { cause: error });
  }
}

function restorePlan(view: View, snapshot: Saved | undefined, scene: string): Plan {
  return attempt(scene, '返回当前任务的可修改行和事件地址', () => restore(view, snapshot));
}

function appendProbe(rows: string[]): void {
  attempt('在新面板追加一行', '新面板的数组可修改，且与其他面板和旧快照独立', () =>
    rows.push('新行'),
  );
}

test('路由持有选中任务，折叠状态只归详情面板', () => {
  check([ownerOf('selectedRun'), ownerOf('expanded')], ['router', 'panel'], '区分深链接和局部偏好');
});

test('任务状态归 Agent 服务，证据原文归知识库', () => {
  check(
    [ownerOf('status'), ownerOf('evidence')],
    ['agent', 'knowledge'],
    '页面不能自行宣告服务端结果',
  );
});

test('没有快照就从零重放当前任务', () => {
  const first = restorePlan(current, undefined, '没有快照时打开当前任务');
  check(first, empty, '不要把尚未读取的第一个事件也跳过');
  appendProbe(first.rows);
  try {
    const next = { ...current, account: 'mei', runId: 'run_other' };
    check(
      restorePlan(next, undefined, '没有快照时打开另一个账号的任务'),
      { ...empty, events: '/v1/runs/run_other/events?after=0' },
      '新任务应使用自己的地址和空列表，不能共享上一个面板的行',
    );
  } finally {
    first.rows.pop();
  }
});

test('仅复用同账号同任务的快照并从已应用序号之后续传', () => {
  const rows = Object.freeze([...saved.entries]);
  const plan = restorePlan(current, Object.freeze({ ...saved, entries: rows }), '恢复匹配的快照');
  check(
    plan,
    { rows, events: '/v1/runs/run_24/events?after=13' },
    'through 是已经处理的序号，不能按可见行数计算',
  );
  check(plan.rows === rows, false, '新面板的数组必须与旧快照独立');
  appendProbe(plan.rows);
  check(plan.rows, [...saved.entries, '新行'], '检查追加的行是否留在新面板');
  check(rows, saved.entries, '新面板应能追加行，不要修改旧快照');
  check(
    restorePlan(current, { ...saved, through: 5, entries: [] }, '恢复没有可见行的快照'),
    { rows: [], events: '/v1/runs/run_24/events?after=5' },
    '没有可见行也可能已经处理过事件',
  );
});

test('换任务或换账号都会舍弃旧行和旧游标', () => {
  const next = { ...current, account: 'lin', runId: 'run_new' };
  for (const [scene, firstSnapshot, nextSnapshot] of [
    ['任务不匹配', { ...saved, runId: 'run_25' }, { ...saved, account: next.account }],
    ['账号不匹配', { ...saved, account: 'li' }, { ...saved, runId: next.runId }],
  ] as const) {
    const first = restorePlan(current, firstSnapshot, scene);
    check(first, empty, `${scene}时应一起丢弃行和游标`);
    appendProbe(first.rows);
    try {
      check(
        restorePlan(next, nextSnapshot, `切换视图后${scene}`),
        { ...empty, events: '/v1/runs/run_new/events?after=0' },
        `${scene}时也不能共享上一个面板刚追加的行`,
      );
    } finally {
      first.rows.pop();
    }
  }
});

test('同一次访问的结果可写入，切换后返回原任务也拒绝旧响应', () => {
  check(
    [accepts(current, { ...current }), accepts(current, { ...current, visit: 2 })],
    [true, false],
    '比较访问编号，不能只看任务 ID 或对象引用',
  );
});

test('其他账号或任务的响应不能覆盖当前视图', () => {
  for (const origin of [
    { ...current, account: 'mei' },
    { ...current, runId: 'run_42' },
  ]) {
    check(accepts(current, origin), false, '核对发请求时的账号和任务');
  }
});

test('原文请求保留知识库、文档编号和引用时的版本', () => {
  for (const [kbId, docId, version] of [
    ['travel', 'expense-policy', 2],
    ['finance', 'expense-policy', 1],
    ['travel', 'rail-terms', 12],
  ] as const) {
    check(
      documentPath({ kbId, docId, version }),
      `/v1/knowledge-bases/${kbId}/documents/${docId}/${version}`,
      '沿用提问时的库和引用里的文档版本',
    );
  }
});
