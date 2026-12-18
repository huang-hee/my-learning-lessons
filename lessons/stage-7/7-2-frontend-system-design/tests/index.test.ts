import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual, types } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import type {
  Draft,
  RenderInput,
  RunView,
  SavedDraft,
  StreamEvent,
} from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const solution = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

function describe(value: unknown): string {
  return inspect(value, { breakLength: Infinity, compact: true, customInspect: false }).replace(
    /\s*\r?\n\s*/g,
    ' ',
  );
}

function attempt<T>(context: string, expected: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const detail = describe(error instanceof Error ? error.message : error);
    throw new Error(`${context}\n期望：${expected}\n实际：执行中断（${detail}）`, { cause: error });
  }
}

function receive(view: RunView, event: StreamEvent): Module.StreamResult {
  return attempt(`任务 ${view.runId} 收到第 ${event.seq} 片`, '返回当前投影和续传位置', () =>
    solution.receive(view, event),
  );
}

function recoverDraft(base: SavedDraft, local: Draft, remote: SavedDraft): Module.Recovery {
  return attempt('比较基线、本地和服务端草稿', '返回可保存的草稿或三方冲突', () =>
    solution.recoverDraft(base, local, remote),
  );
}

function scheduleProjection(input: RenderInput): Module.RenderDecision {
  return attempt('判断显示节奏与滚动位置', '返回是否提交、是否跟随', () =>
    solution.scheduleProjection(input),
  );
}

function check(actual: unknown, expected: unknown, context: string): void {
  if (isDeepStrictEqual(actual, expected)) return;

  const returnedPromise = types.isPromise(actual);
  if (returnedPromise) void actual.catch(() => {});
  const detail = returnedPromise ? '返回了 Promise，请直接返回结果' : describe(actual);
  throw new Error(`${context}\n期望：${describe(expected)}\n实际：${detail}`);
}

const current = (seq: number): RunView => ({
  runId: 'trip',
  seq,
  text: '住宿',
  status: 'running',
});
const delta = (seq: number, text: string, runId = 'trip'): StreamEvent => ({
  runId,
  seq,
  type: 'delta',
  text,
});

test('连续的事件推进游标，重复片和其他任务的片不改正文', () => {
  const view = current(5);
  const applied = receive(view, delta(6, '报销'));
  check(applied, { view: { ...view, seq: 6, text: '住宿报销' }, resumeAfter: null }, '第 6 片到达');
  check(receive(applied.view, delta(6, '报销')), applied, '第 6 片重复到达');
  check(receive(applied.view, delta(7, '别的任务', 'other')), applied, '另一个任务的片到达');
});

test('出现缺片时保留连续游标并给出续传位置', () => {
  for (const seq of [0, 9]) {
    const view = current(seq);
    check(receive(view, delta(seq + 2, '后半截')), { view, resumeAfter: seq }, '中间一片没到');
  }
});

test('只由连续的终态事件结束任务，终态后忽略迟到的片', () => {
  const view = current(5);
  const other = receive(view, { runId: 'trip', seq: 6, type: 'other' });
  check(other, { view: { ...view, seq: 6 }, resumeAfter: null }, '遇到正常占序号的非正文事件');
  for (const status of ['completed', 'failed', 'cancelled'] as const) {
    const beforeGap = current(16);
    check(
      receive(beforeGap, { runId: 'trip', seq: 18, type: 'terminal', status }),
      { view: beforeGap, resumeAfter: 16 },
      '缺第 17 片时先收到第 18 片终态，请保留当前投影并从连续游标续传',
    );
    const ended = receive(other.view, { runId: 'trip', seq: 7, type: 'terminal', status });
    check(ended, { view: { ...view, seq: 7, status }, resumeAfter: null }, '收到连续终态');
    check(receive(ended.view, delta(8, '迟到')), ended, '收到终态后又来了一片');
  }
});

const base: SavedDraft = {
  revision: '7',
  blocks: { summary: '待审核', evidence: 'travel/expense-policy/1' },
};
const local: Draft = { ...base.blocks, summary: '补上超额例外' };
const remote: SavedDraft = {
  revision: '8',
  blocks: { ...base.blocks, evidence: 'travel/expense-policy/2' },
};

const localEvidence: Draft = { ...base.blocks, evidence: 'travel/expense-policy/2' };

test('合并不同区块的改动并使用服务端最新草稿版本', () => {
  check(
    recoverDraft(base, local, remote),
    {
      kind: 'ready',
      expectedRevision: '8',
      blocks: { summary: local.summary, evidence: remote.blocks.evidence },
    },
    '甲改摘要，乙改引用',
  );
  check(
    recoverDraft(base, localEvidence, { ...remote, blocks: local }),
    {
      kind: 'ready',
      expectedRevision: '8',
      blocks: { summary: local.summary, evidence: localEvidence.evidence },
    },
    '甲改引用，乙改摘要，请合并两个区块的改动',
  );
  check(
    recoverDraft(base, local, { ...remote, blocks: local }),
    { kind: 'ready', expectedRevision: '8', blocks: local },
    '两人将摘要改成相同内容',
  );
});

test('同一区块改成不同内容时保留三份版本供人工处理', () => {
  const changed = { ...remote, blocks: { ...remote.blocks, summary: '财务复核' } };
  check(
    recoverDraft(base, local, changed),
    { kind: 'conflict', base, local, remote: changed },
    '摘要冲突',
  );
  const remoteEvidence = {
    ...remote,
    blocks: { ...base.blocks, evidence: 'finance/expense-policy/1' },
  };
  check(
    recoverDraft(base, localEvidence, remoteEvidence),
    { kind: 'conflict', base, local: localEvidence, remote: remoteEvidence },
    '两人把证据改成不同引用，请保留基线和两份草稿',
  );
});

const input: RenderInput = {
  elapsedMs: 9,
  maxWaitMs: 20,
  pending: true,
  terminal: false,
  pinned: true,
};

test('合批窗口未到时暂缓提交，到期或有待显示的终态时立即提交', () => {
  check(scheduleProjection(input), { commit: false, followTail: false }, '窗口还有时间');
  check(
    scheduleProjection({ ...input, elapsedMs: input.maxWaitMs }),
    { commit: true, followTail: true },
    '正好到窗口上限',
  );
  check(
    scheduleProjection({ ...input, terminal: true }),
    { commit: true, followTail: true },
    '窗口未到但收到终态',
  );
});

test('向上翻阅时提交内容也不跟随底部，没有待显示内容时不提交', () => {
  check(
    scheduleProjection({ ...input, terminal: true, pinned: false }),
    { commit: true, followTail: false },
    '用户上翻时收到终态',
  );
  check(
    scheduleProjection({ ...input, terminal: true, pending: false }),
    { commit: false, followTail: false },
    '没有待显示内容',
  );
});
