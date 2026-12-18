import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test, vi } from 'vitest';
import type { AgentEvent, Note } from '../solution/src/contracts.ts';
import type * as ReviewModule from '../solution/src/review.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { readReview, buildApproval, submitOnce } = (await import(
  join(target, 'src', 'review.ts')
)) as typeof ReviewModule;

const at = '2026-01-01T00:00:00.000Z';
const original = { title: '标准', content: '旧值 500 元' };
const edited = { title: '已核对标准', content: '住宿每晚有效上限 650 元' };

const request: AgentEvent = {
  run_id: 'run_a',
  seq: 1,
  at,
  type: 'tool.approval_required',
  data: { call_id: 'call_a', name: 'save_note', arguments: original },
};
const resolved: AgentEvent = {
  run_id: 'run_a',
  seq: 2,
  at,
  type: 'tool.approval_resolved',
  data: { call_id: 'call_a', decision: 'approve', arguments: edited },
};

async function verify(read: () => unknown, expected: unknown, problem: string) {
  let actual: unknown;
  try {
    actual = await read();
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : inspect(error);
    explain(problem, expected, `抛出异常：${detail}`);
  }
  if (!isDeepStrictEqual(actual, expected)) {
    explain(problem, expected, printable(actual));
  }
}

function printable(value: unknown): string {
  return inspect(value, { breakLength: Infinity, maxStringLength: 90 });
}

function explain(problem: string, expected: unknown, actual: string): never {
  throw new Error(`发生了什么：${problem}\n期望：${printable(expected)}\n实际：${actual}`);
}

test('审批以决定事件中的最终参数为准，重放不会退回等待', async () => {
  await verify(
    () => readReview('run_a', [request])?.status,
    'waiting_approval',
    '收到等待确认事件后读取审批状态',
  );
  await verify(
    () => {
      const review = readReview('run_a', [resolved, request, resolved, request]);
      return [review?.status, review?.decision, review?.original, review?.final];
    },
    ['running', 'approve', original, edited],
    '乱序和重复到达的事件中包含已确认决定',
  );
});

test('相同调用 ID 的其他任务不能改写本任务，取消后保持终态', async () => {
  const otherRun = { ...resolved, run_id: 'run_b' };
  const otherCall = { ...resolved, data: { ...resolved.data, call_id: 'call_b' } };
  const cancelled: AgentEvent = {
    run_id: 'run_a',
    seq: 2,
    at,
    type: 'run.cancelled',
    data: {},
  };
  const lateResolution = { ...resolved, seq: 3 };
  const lateRequest = { ...request, seq: 3 };
  await verify(
    () => readReview('run_a', [request, otherRun])?.status,
    'waiting_approval',
    '另一个任务的决定使用同一个工具调用 ID',
  );
  await verify(
    () => {
      const review = readReview('run_a', [request, otherCall]);
      return [review?.status, review?.decision, review?.final];
    },
    ['waiting_approval', undefined, undefined],
    '同一个任务收到另一个工具调用的批准决定',
  );
  await verify(
    () => readReview('run_a', [request, cancelled, lateResolution])?.status,
    'cancelled',
    '取消之后才看到决定事件',
  );
  await verify(
    () => readReview('run_a', [request, cancelled, lateRequest])?.status,
    'cancelled',
    '模拟快照在取消事件后又包含一条等待确认事件',
  );
  const completed: AgentEvent = {
    run_id: 'run_a',
    seq: 3,
    at,
    type: 'run.completed',
    data: { output: '笔记已保存。' },
  };
  await verify(
    () => readReview('run_a', [request, resolved, completed])?.status,
    'completed',
    '服务继续执行并发出任务完成事件',
  );
});

test('同意时提交当前草稿的完整参数快照', async () => {
  await verify(
    () => {
      const draft = { ...edited };
      const prepared = buildApproval('approve', draft);
      draft.content = '提交后改过的本地内容';
      return prepared;
    },
    { body: { decision: 'approve', arguments: edited } },
    '发出同意后本地草稿又变化',
  );
});

test('拒绝时只提交决定，草稿无效也能拒绝', async () => {
  await verify(
    () => buildApproval('reject', { title: '', content: '' }),
    { body: { decision: 'reject' } },
    '拒绝一份空的草稿',
  );
});

test('同意前拦住空白或超过限制的参数，边界值仍能提交', async () => {
  const invalid: [Note, string][] = [
    [{ title: ' ', content: '有效正文' }, '标题只有空格'],
    [{ title: '有效标题', content: '' }, '正文是空字符串'],
    [{ title: '有效标题', content: ' \t\n　' }, '正文只有空格、制表符和换行'],
    [{ title: '旅'.repeat(101), content: '有效正文' }, '标题有 101 个字符'],
    [{ title: '有效标题', content: '🧳'.repeat(2001) }, '正文有 2001 个字符'],
  ];
  for (const [note, problem] of invalid) {
    await verify(
      () => {
        const prepared = buildApproval('approve', note);
        return 'error' in prepared && prepared.error.length > 0 ? '返回校验提示' : prepared;
      },
      '返回校验提示',
      `同意待保存草稿时，${problem}`,
    );
  }
  const limit = { title: '🧳'.repeat(100), content: '🧳'.repeat(2000) };
  await verify(
    () => buildApproval('approve', limit),
    { body: { decision: 'approve', arguments: limit } },
    '标题和正文正好达到字符数上限',
  );
});

test('同一个审批连续提交只发送一次', async () => {
  const active = new Set<string>();
  const send = vi.fn(() => Promise.resolve(200));
  await verify(
    () => {
      const first = submitOnce(active, '审批甲', send);
      const second = submitOnce(active, '审批甲', send);
      return Promise.all([first, second]);
    },
    [200, undefined],
    '同一调用栈中再次点击同一个审批',
  );
  await verify(() => send.mock.calls.length, 1, '统计同一个审批实际发送的请求数');
  await verify(() => submitOnce(active, '审批甲', send), 200, '收到 200 响应后再次提交同一审批');
  await verify(() => send.mock.calls.length, 2, '统计收到响应后再次提交的请求数');
});

test('一个审批等待响应时，另一个审批仍可提交', async () => {
  const active = new Set<string>();
  const delayed = Promise.withResolvers<number>();
  await verify(
    async () => {
      const first = submitOnce(active, '审批甲', () => delayed.promise);
      try {
        return await submitOnce(active, '审批乙', () => Promise.resolve(200));
      } finally {
        delayed.resolve(200);
        await first;
      }
    },
    200,
    '等待甲时马上审批乙',
  );
});

test('审批提交出错后可再次提交', async () => {
  const active = new Set<string>();
  const failures: [() => Promise<number>, string, string][] = [
    [() => Promise.reject(new Error('模拟断线')), '模拟断线', '请求异步失败'],
    [
      () => {
        throw new Error('模拟发送异常');
      },
      '模拟发送异常',
      '发送函数同步抛出异常',
    ],
  ];
  for (const [send, message, problem] of failures) {
    await verify(
      async () => {
        try {
          await submitOnce(active, '审批甲', send);
        } catch (error) {
          return error instanceof Error ? error.message : error;
        }
        return '提交没有报告异常';
      },
      message,
      problem,
    );
    await verify(
      () => submitOnce(active, '审批甲', () => Promise.resolve(200)),
      200,
      `${problem}后重新提交同一审批`,
    );
  }
  const conflict = { status: 409, code: 'approval_conflict' };
  await verify(
    () => submitOnce(active, '审批甲', () => Promise.resolve(conflict)),
    conflict,
    '服务正常返回审批冲突响应',
  );
  await verify(
    () => submitOnce(active, '审批甲', () => Promise.resolve(200)),
    200,
    '收到 409 响应后再次提交同一审批',
  );
});
