import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Api, Message, Run, RunEvent } from '../src/harness/api.ts';
import {
  expectContiguous,
  expectSingleTerminalAtEnd,
  readUntilClosed,
  typesOf,
} from '../src/harness/events.ts';
import { callTool, startForThisTest } from '../src/harness/fixtures.ts';
import { createTempDir, restartTestTimeout, type Target } from '../src/harness/target.ts';
import { lastErrors } from '../../../../packages/lesson-kit/src/crash/index.ts';

const SESSIONS = 50;
/** 每个任务算不同的数，内容串到别的任务里时能看出来。 */
const inputOf = (index: number) => callTool('calculator', { expression: `${index} + 1000` });

interface Snapshot {
  run: Run;
  events: RunEvent[];
  messages: Message[];
}

async function snapshot(api: Api, runId: string): Promise<Snapshot> {
  const events = await readUntilClosed(await api.openEvents(runId));
  const run = await api.getRun(runId);
  return { run, events, messages: await api.messages(run.session_id) };
}

/** 没有完成的任务：并发写数据库丢了写入、报错时，任务以 failed 结束，原因在 error 和服务自己的输出里 */
function expectCompleted(snapshots: Snapshot[], target: Target): void {
  const broken = snapshots.flatMap(({ run }, index) =>
    run.status === 'completed' ? [] : [{ run, index }],
  );
  const [first] = broken;
  if (first === undefined) return;
  const { run, index } = first;
  const log = lastErrors(target.logs());
  expect.fail(
    [
      `${SESSIONS} 个会话同时执行时，有 ${broken.length} 个任务没有完成。第一个是第 ${index + 1} 个会话（${run.session_id}）：` +
        (run.error === null ? `状态是 ${run.status}` : `${run.error.code}：${run.error.message}`),
      ...(log === '' ? [] : ['服务最后的输出：', log]),
      `期望：${SESSIONS} 个任务都是 completed`,
      `实际：${broken.length} 个不是，第一个是 ${run.status}，执行了 ${run.steps} 步、写了 ${run.last_seq} 个事件`,
    ].join('\n'),
  );
}

function expectIntact({ run, events, messages }: Snapshot, index: number): void {
  const result = { value: index + 1000 };
  expect(run, `第 ${index + 1} 个会话的任务`).toMatchObject({
    status: 'completed',
    input: inputOf(index),
    output: '完成',
  });
  expectContiguous(events);
  expectSingleTerminalAtEnd(events);
  expect(run.last_seq).toBe(events.at(-1)?.seq);
  expect(
    typesOf(events).filter((type) => type !== 'message.delta'),
    `第 ${index + 1} 个会话的事件（不算 message.delta）`,
  ).toEqual([
    'run.started',
    'tool.requested',
    'tool.completed',
    'message.completed',
    'run.completed',
  ]);
  for (const event of events) expect(event.run_id).toBe(run.id);
  const [requested, completed] = events.filter((event) => event.type.startsWith('tool.'));
  expect(requested?.data.arguments).toEqual({ expression: `${index} + 1000` });
  expect(completed?.data).toEqual({ call_id: requested?.data.call_id, result });

  expect(
    messages.map((message) => message.role),
    `第 ${index + 1} 个会话的消息应是用户、工具、助手各一条，少了说明有写入丢了`,
  ).toEqual(['user', 'tool', 'assistant']);
  for (const message of messages) expect(message.run_id).toBe(run.id);
  expect(messages[0]?.content).toBe(inputOf(index));
  expect(messages[1]?.tool_call_id).toBe(requested?.data.call_id);
  expect(JSON.parse(messages[1]!.content)).toEqual(result);
  expect(messages[2]?.content).toBe('完成');
}

describe('第 5 步 工具：同时执行很多任务', () => {
  it(
    `${SESSIONS} 个会话同时执行带工具的任务：每个任务的事件和消息都完整、只属于自己，重启后仍然如此`,
    async ({ onTestFinished }) => {
      const dbPath = join(createTempDir(), 'agent-core.db');
      const first = await startForThisTest(onTestFinished, { dbPath });
      const runs = await Promise.all(
        Array.from({ length: SESSIONS }, (_, index) => first.api.createRun(inputOf(index))),
      );
      const before = await Promise.all(runs.map((run) => snapshot(first.api, run.id)));
      expectCompleted(before, first.target);
      before.forEach(expectIntact);
      const messageIds = before.flatMap((item) => item.messages.map((message) => message.id));
      expect(new Set(messageIds).size, '消息的 id 不应重复').toBe(messageIds.length);
      await first.target.stop();

      const second = await startForThisTest(onTestFinished, { dbPath });
      const after = await Promise.all(runs.map((run) => snapshot(second.api, run.id)));
      expect(after).toEqual(before);
    },
    restartTestTimeout() + 30_000,
  );
});
