import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { Core } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
type Service = InstanceType<typeof Core>;
type Frame = {
  seq: number;
  name: string;
  data: { seq: number; run_id: string; type: string; data?: { error?: { code?: string } } };
};
const display = { breakLength: Infinity, compact: true };

async function check(expected: unknown, work: () => unknown, summary: string): Promise<void> {
  let actual: unknown;
  try {
    actual = await work();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${summary}\n期望：${inspect(expected, display)}\n实际：抛出异常 ${reason}`, {
      cause: error,
    });
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(
      `${summary}\n期望：${inspect(expected, display)}\n实际：${inspect(actual, display)}`,
    );
  }
}

async function inMemory(work: (core: Service) => unknown): Promise<unknown> {
  const core = new Core(':memory:');
  try {
    return await work(core);
  } finally {
    core.close();
  }
}

function created(core: Service, owner = 'north', key = 'request-1'): string {
  const result = core.create(owner, key, '整理三条异常');
  if (!('run' in result)) throw new Error(`创建任务失败（${result.code}）`);
  return result.run.id;
}

function waiting(core: Service, key = 'request-1'): { id: string; call: string } {
  const id = created(core, 'north', key);
  const call = core.requestNote('north', id, '三条异常已分类');
  if (!call) throw new Error('模拟执行器没有产生待审批调用');
  return { id, call };
}

async function readFrames(response: Response): Promise<Frame[]> {
  const frames = (await response.text()).replace(/\r\n|\r/g, '\n').split('\n\n');
  frames.pop();
  return frames.flatMap((frame) => {
    const lines = frame.split('\n');
    const id = lines.find((line) => line.startsWith('id:'));
    const name = lines.find((line) => line.startsWith('event:'));
    const data = lines.find((line) => line.startsWith('data:'));
    if (!id && !name && !data) return [];
    if (!id || !name || !data) throw new Error('SSE 帧缺少 id、event 或 data');
    return [
      {
        seq: Number(id.slice(3)),
        name: name.slice(6).trim(),
        data: JSON.parse(data.slice(5)) as Frame['data'],
      },
    ];
  });
}

test('同主体以原键重试返回原任务的最新状态', async () => {
  await check(
    [201, 200, true, 'waiting_approval', 3],
    () =>
      inMemory((core) => {
        const first = core.create('north', 'ticket:2', '记录异常');
        if (!('run' in first)) return first;
        core.requestNote('north', first.run.id, '记录');
        const again = core.create('north', 'ticket:2', '记录异常');
        return 'run' in again
          ? [
              first.status,
              again.status,
              again.run.id === first.run.id,
              again.run.status,
              again.run.last_seq,
            ]
          : again;
      }),
    '查找请求键后读回同一条任务的当前快照。',
  );
});

test('原键换输入返回冲突，其他主体可用同名键', async () => {
  await check(
    [{ status: 409, code: 'idempotency_conflict' }, 201, true],
    () =>
      inMemory((core) => {
        const id = created(core, 'north', 'key-shared');
        const conflict = core.create('north', 'key-shared', '另一个输入');
        const other = core.create('south', 'key-shared', '另一个输入');
        return [conflict, other.status, 'run' in other && other.run.id !== id];
      }),
    '幂等键的命名空间来自调用主体，同一主体还要比较输入内容。',
  );
});

test('只有匹配的审批才保存笔记，重复批准不会追加事件', async () => {
  await check(
    [undefined, 404, 404, 200, 200, 409, '三条异常已分类', 'completed', 6, 6],
    () =>
      inMemory((core) => {
        const { id, call } = waiting(core);
        const before = core.savedNote('north', id);
        const wrong = core.decide('north', id, 'call_missing', 'approve');
        const foreign = core.decide('south', id, call, 'approve');
        const first = core.decide('north', id, call, 'approve');
        const again = core.decide('north', id, call, 'approve');
        const conflict = core.decide('north', id, call, 'reject');
        return [
          before,
          wrong.status,
          foreign.status,
          first.status,
          again.status,
          conflict.status,
          core.savedNote('north', id),
          core.read('north', id)?.status,
          'run' in first && first.run.last_seq,
          core.read('north', id)?.last_seq,
        ];
      }),
    '待审批时先核对调用归属，已记录决定时走幂等或冲突分支。',
  );
});

test('拒绝留下工具失败结果且不保存笔记', async () => {
  await check(
    [200, 200, undefined, 'completed', 6],
    () =>
      inMemory((core) => {
        const { id, call } = waiting(core);
        const first = core.decide('north', id, call, 'reject');
        const replay = core.decide('north', id, call, 'reject');
        const run = core.read('north', id);
        return [
          first.status,
          replay.status,
          core.savedNote('north', id),
          run?.status,
          run?.last_seq,
        ];
      }),
    '把拒绝交回模拟执行器消费，保存工具本身只在批准后执行。',
  );
});

test('取消后只留一个取消终态，迟到的批准不会执行', async () => {
  await check(
    [200, 200, 'cancelled', 4, 409, undefined, 'run.cancelled', 6],
    () =>
      inMemory(async (core) => {
        const { id, call } = waiting(core);
        const first = core.cancel('north', id);
        const second = core.cancel('north', id);
        const late = core.decide('north', id, call, 'approve');
        const frames = await readFrames(core.events('north', id, 3));
        const done = waiting(core, 'next');
        core.decide('north', done.id, done.call, 'approve');
        core.cancel('north', done.id);
        return [
          first.status,
          second.status,
          core.read('north', id)?.status,
          core.read('north', id)?.last_seq,
          late.status,
          core.savedNote('north', id),
          frames.at(-1)?.name,
          core.read('north', done.id)?.last_seq,
        ];
      }),
    '取消把待审批变成终态，后续操作不能移动已终止任务的序号。',
  );
});

test('SSE 只回放游标之后的事件，帧序号与信封一致', async () => {
  await check(
    [
      true,
      [
        [4, 'tool.approval_resolved', true],
        [5, 'tool.failed', true],
        [6, 'run.completed', true],
      ],
      'tool_rejected',
      6,
    ],
    () =>
      inMemory(async (core) => {
        const { id, call } = waiting(core);
        core.decide('north', id, call, 'reject');
        const response = core.events('north', id, 3);
        const frames = await readFrames(response);
        const failure = frames[1]?.data;
        return [
          response.headers.get('content-type')?.startsWith('text/event-stream'),
          frames.map(({ seq, name, data }) => [
            seq,
            name,
            data.run_id === id && data.seq === seq && data.type === name,
          ]),
          failure?.data?.error?.code,
          core.read('north', id)?.last_seq,
        ];
      }),
    '重连时只读取严格大于游标的持久化事件，并逐帧核对信封与事件字段。',
  );
});

test('游标越界返回 400，只有终态已追平时返回 204', async () => {
  await check(
    [200, 400, 400, 400, 204, 404],
    () =>
      inMemory((core) => {
        const id = created(core);
        const empty = core.events('north', id, 0);
        const tooFar = core.events('north', id, 1);
        const negative = core.events('north', id, -1);
        const fractional = core.events('north', id, 0.5);
        core.cancel('north', id);
        return [
          empty.status,
          tooFar.status,
          negative.status,
          fractional.status,
          core.events('north', id, 1).status,
          core.events('south', id, 0).status,
        ];
      }),
    '先判断读取权限和游标范围，再用任务终态与最后序号判断是否还有内容。',
  );
});

test('重启为未完成任务补一次失败事件并保留已完成记录和请求键', async () => {
  await check(
    [
      'failed',
      'failed',
      'run.failed',
      'server_restarted',
      'completed',
      '三条异常已分类',
      200,
      true,
      'failed',
      0,
    ],
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'mll-12-9-test-'));
      try {
        const file = join(dir, 'core.sqlite');
        const first = new Core(file);
        const { queued, pending, done } = (() => {
          try {
            const queued = created(first, 'north', 'still-queued');
            const pending = waiting(first);
            const done = waiting(first, 'done');
            first.decide('north', done.id, done.call, 'approve');
            return { queued, pending, done };
          } finally {
            first.close();
          }
        })();

        const next = new Core(file);
        const observation = await (async () => {
          try {
            const frames = await readFrames(next.events('north', pending.id, 3));
            const failure = frames[0]?.data;
            const replay = next.create('north', 'request-1', '整理三条异常');
            return [
              next.read('north', queued)?.status,
              next.read('north', pending.id)?.status,
              frames[0]?.name,
              failure?.data?.error?.code,
              next.read('north', done.id)?.status,
              next.savedNote('north', done.id),
              replay.status,
              'run' in replay && replay.run.id === pending.id,
              'run' in replay && replay.run.status,
            ];
          } finally {
            next.close();
          }
        })();

        const reopened = new Core(file);
        try {
          const response = reopened.events('north', pending.id, 4);
          return [...observation, (await readFrames(response)).length];
        } finally {
          reopened.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    '重新打开同一数据库时只结束非终态任务，原来的请求键和已保存笔记仍可查询。',
  );
});
