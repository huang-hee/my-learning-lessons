import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, inject, it } from 'vitest';
import type { Api } from '../src/harness/api.ts';
import {
  expectContiguous,
  expectSingleTerminalAtEnd,
  ofType,
  readEvents,
  readUntilClosed,
} from '../src/harness/events.ts';
import {
  modelRequests,
  runToEnd,
  runUntil,
  scenario,
  startForThisTest,
  useTarget,
} from '../src/harness/fixtures.ts';
import { createTempDir, restartTestTimeout } from '../src/harness/target.ts';

const fixture = useTarget();

/** 等待不足 1 毫秒的时间；定时器最短 1 毫秒，做不到。 */
async function spin(milliseconds: number) {
  const end = performance.now() + milliseconds;
  while (performance.now() < end) await new Promise((resolve) => setImmediate(resolve));
}

/** 取消之后等一会儿，确认任务不再产生任何事件、状态也不再变化。 */
async function expectFrozen(api: Api, runId: string) {
  const before = await api.getRun(runId);
  await sleep(500);
  const after = await api.getRun(runId);
  expect(after, '取消后任务不应再有任何变化').toEqual(before);
  const events = await readUntilClosed(await api.openEvents(runId));
  expectContiguous(events);
  expect(expectSingleTerminalAtEnd(events).type).toBe('run.cancelled');
}

describe('第 6 步 取消', () => {
  it('取消正在输出的任务：返回 cancelled，写入 run.cancelled，之后不再有任何事件', async () => {
    const api = fixture().api;
    const { run, stream } = await runUntil(api, scenario('slow'), 'message.delta');
    const cancelled = await api.cancel(run.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.ended_at).not.toBeNull();
    expect(cancelled.output).toBeNull();
    const rest = await readUntilClosed(stream);
    expect(rest.at(-1)?.type).toBe('run.cancelled');
    await expectFrozen(api, run.id);
  });

  it('发起后立即取消也能生效', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('text'));
    expect((await api.cancel(run.id)).status).toBe('cancelled');
    await expectFrozen(api, run.id);
  });

  it('等待确认时取消：任务变为 cancelled，之后再确认返回 409 run_not_waiting_approval', async () => {
    const api = fixture().api;
    const { run, stream, events } = await runUntil(
      api,
      scenario('tool-approval'),
      'tool.approval_required',
    );
    stream.close();
    expect((await api.cancel(run.id)).status).toBe('cancelled');
    const callId = events.at(-1)!.data.call_id!;
    await api.expectError(
      409,
      'run_not_waiting_approval',
      'POST',
      `/v1/runs/${run.id}/approvals/${callId}`,
      {
        body: { decision: 'approve' },
      },
    );
    await expectFrozen(api, run.id);
  });

  it('等待确认时取消：没有保存笔记；同一会话的下一个任务正常完成，不带没有结果的工具调用', async () => {
    const api = fixture().api;
    const { run, stream } = await runUntil(
      api,
      scenario('tool-approval'),
      'tool.approval_required',
    );
    stream.close();
    await api.cancel(run.id);
    expect((await api.allNotes()).filter((note) => note.run_id === run.id)).toEqual([]);

    const marker = randomUUID();
    const next = await runToEnd(api, scenario('default', marker), { sessionId: run.session_id });
    expect(next.run.status).toBe('completed');
    const { requests } = await modelRequests(marker);
    const conversation = requests[0]!.messages.filter((message) => message.role !== 'system');
    expect(conversation).toEqual([
      { role: 'user', content: run.input },
      { role: 'user', content: next.run.input },
    ]);
  });

  it('批准和取消几乎同时到达，重复 80 次：有笔记当且仅当有 tool.completed 和对应的 tool 消息', async () => {
    const api = fixture().api;
    const race = async (delay: number) => {
      const { run, stream, events } = await runUntil(
        api,
        scenario('tool-approval'),
        'tool.approval_required',
      );
      const callId = events.at(-1)!.data.call_id!;
      const decision = api.decide(run.id, callId, { decision: 'approve' });
      await spin(delay);
      await Promise.all([decision, api.cancel(run.id)]);
      const rest = await readUntilClosed(stream);
      expectSingleTerminalAtEnd(rest);
      const completed = ofType(rest, 'tool.completed').map((event) => event.data.result?.note_id);
      const messages = await api.messages(run.session_id);
      const results = messages.filter((message) => message.role === 'tool');
      return { runId: run.id, completed, results };
    };
    const outcomes: Awaited<ReturnType<typeof race>>[] = [];
    // 4 路同时进行，每路重复 20 次。要测的是工具执行和记录结果之间的空隙，它离批准有多久随实现和机器变化：
    // 上一次工具没来得及执行，这一次就晚一点取消；已经执行完，就早一点取消，让取消总落在空隙附近
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        let delay = 1;
        for (let round = 0; round < 20; round += 1) {
          const outcome = await race(delay);
          outcomes.push(outcome);
          const change = Math.max(0.1, 1 / (round + 1));
          delay = Math.max(0, delay + (outcome.completed.length === 0 ? change : -change));
        }
      }),
    );
    const notes = await api.allNotes();
    for (const { runId, completed, results } of outcomes) {
      const saved = notes.filter((note) => note.run_id === runId).map((note) => note.id);
      expect(saved, '保存的笔记应和 tool.completed 一一对应').toEqual(completed);
      expect(results, 'tool 消息应和 tool.completed 一一对应').toHaveLength(completed.length);
    }
  });

  it('取消正在执行的耗时工具：立即结束，不等工具执行完', async () => {
    const api = fixture().api;
    const { run, stream } = await runUntil(api, scenario('slow-tool'), 'tool.requested');
    stream.close();
    const started = Date.now();
    expect((await api.cancel(run.id)).status).toBe('cancelled');
    await expectFrozen(api, run.id);
    // slow_task 要 5 秒；取消生效后它的结果不应再出现
    await sleep(Math.max(0, 5500 - (Date.now() - started)));
    const events = await readUntilClosed(await api.openEvents(run.id));
    expect(ofType(events, 'tool.completed')).toHaveLength(0);
    expect(events.at(-1)?.type).toBe('run.cancelled');
  });

  it('取消后立即中止正在进行的模型请求，不再继续读取模型的流', async () => {
    const api = fixture().api;
    // slow 检查已经输出的流。hang 不再发片，能发现只在下一片到来时才退出的实现。
    for (const mode of ['slow', 'hang'] as const) {
      const marker = randomUUID();
      const mockUrl = inject('mockLlmBaseUrl').replace(/\/v1$/, '');
      const activeRequests = async () =>
        (
          (await (await fetch(`${mockUrl}/_mock/active?contains=${marker}`)).json()) as {
            active: number;
          }
        ).active;

      const { run, stream } = await runUntil(
        api,
        scenario(mode, marker),
        mode === 'slow' ? 'message.delta' : 'run.started',
      );
      stream.close();
      if (mode === 'hang') {
        const startedDeadline = Date.now() + 5000;
        while ((await activeRequests()) === 0 && Date.now() < startedDeadline) await sleep(20);
      }
      expect(await activeRequests(), '取消前模型请求应在进行中').toBe(1);
      await api.cancel(run.id);
      const deadline = Date.now() + 2000;
      while ((await activeRequests()) > 0 && Date.now() < deadline) await sleep(20);
      expect(await activeRequests(), '取消后 2 秒内应断开模型请求').toBe(0);
    }
  });

  it('重复取消返回 200，状态不变，不产生新事件', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('slow'));
    const first = await api.cancel(run.id);
    const second = await api.cancel(run.id);
    expect(second).toEqual(first);
  });

  it('取消已完成的任务返回 200 和原来的状态，不产生事件', async () => {
    const api = fixture().api;
    const { run } = await runToEnd(api, scenario('default'));
    const after = await api.cancel(run.id);
    expect(after).toEqual(run);
  });

  it('取消后可以在同一个会话里发起新任务', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('slow'));
    await api.cancel(run.id);
    const next = await api.createRun(scenario('default'), { sessionId: run.session_id });
    expect(next.session_id).toBe(run.session_id);
  });

  it('多个连接同时观察取消：每个连接都以同一个 run.cancelled 结束', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('slow'));
    const streams = await Promise.all([api.openEvents(run.id), api.openEvents(run.id)]);
    await Promise.all(
      streams.map((stream) =>
        readEvents(stream, { until: (event) => event.type === 'message.delta' }),
      ),
    );
    await api.cancel(run.id);
    const tails = await Promise.all(streams.map((stream) => readUntilClosed(stream)));
    expect(tails[0]?.at(-1)).toEqual(tails[1]?.at(-1));
    expect(tails[0]?.at(-1)?.type).toBe('run.cancelled');
  });

  it('取消与完成几乎同时发生：每个任务只有一个终态事件，任务状态与它一致', async () => {
    const api = fixture().api;
    const { run: sample } = await runToEnd(api, scenario('default'));
    const runs = await Promise.all(
      Array.from({ length: 12 }, () => api.createRun(scenario('default'))),
    );
    // 看到倒数第 2～5 个事件时发出取消，制造两边同时写终态的机会。
    // 不按时间算：机器快慢不同，固定的毫秒数可能总是落在完成之前
    await Promise.all(
      runs.map(async (run, index) => {
        const stream = await api.openEvents(run.id);
        const seq = sample.last_seq - 1 - (index % 4);
        await readEvents(stream, { until: (event) => event.seq === seq });
        await api.cancel(run.id);
        stream.close();
      }),
    );
    // 同时读各任务的事件流：规格允许终态后 5 秒才关闭连接，逐个读会把这段时间累加 12 次
    await Promise.all(
      runs.map(async (run) => {
        const events = await readUntilClosed(await api.openEvents(run.id));
        expectContiguous(events);
        const terminal = expectSingleTerminalAtEnd(events);
        const final = await api.getRun(run.id);
        expect(terminal.type).toBe(
          final.status === 'completed' ? 'run.completed' : 'run.cancelled',
        );
        expect(final.last_seq).toBe(terminal.seq);
      }),
    );
  });

  it(
    '重启后，等待确认和已取消的任务的会话消息仍可读取，内容不变',
    async ({ onTestFinished }) => {
      const dbPath = join(createTempDir(), 'agent-core.db');
      const first = await startForThisTest(onTestFinished, { dbPath });
      const waiting = await first.api.createRun(scenario('tool-approval'));
      await first.api.waitForRun(waiting.id, (run) => run.status === 'waiting_approval');
      const { run: cancelled, stream } = await runUntil(
        first.api,
        scenario('slow'),
        'message.delta',
      );
      stream.close();
      await first.api.cancel(cancelled.id);
      const sessions = [waiting.session_id, cancelled.session_id];
      const read = (api: typeof first.api) => Promise.all(sessions.map((id) => api.messages(id)));
      const before = await read(first.api);
      for (const messages of before) {
        expect(messages.map((message) => message.role)).toEqual(['user']);
      }
      await first.target.stop();

      const second = await startForThisTest(onTestFinished, { dbPath });
      expect(await read(second.api)).toEqual(before);
      expect((await second.api.getRun(cancelled.id)).status).toBe('cancelled');
    },
    restartTestTimeout(),
  );

  it('取消不存在的任务返回 404 not_found', async () => {
    await fixture().api.expectError(404, 'not_found', 'POST', '/v1/runs/run_missing/cancel');
  });
});
