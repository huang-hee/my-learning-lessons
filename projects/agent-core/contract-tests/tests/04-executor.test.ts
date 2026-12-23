import { randomUUID } from 'node:crypto';
import { LONG_TEXT } from '@mll/mock-llm';
import { describe, expect, it } from 'vitest';
import type { Api } from '../src/harness/api.ts';
import {
  expectContiguous,
  expectSingleTerminalAtEnd,
  ofType,
  readEvents,
  readUntilClosed,
  typesOf,
} from '../src/harness/events.ts';
import {
  elapsedBetween,
  mockLlmUrl,
  runToEnd,
  scenario,
  useTarget,
} from '../src/harness/fixtures.ts';
import { describeStatuses } from '../src/harness/status.ts';

const fixture = useTarget();
const shortTimeout = useTarget({ env: { LLM_TIMEOUT_MS: '800' } });
// 端口 1 上没有服务，连接会被立即拒绝
const unreachableLlm = useTarget({ env: { LLM_BASE_URL: 'http://127.0.0.1:1/v1' } });

async function expectFailure(api: Api, scenarioName: string, code: string) {
  const input = scenario(scenarioName);
  const { run, events, receivedAt } = await runToEnd(api, input);
  expect(run.status).toBe('failed');
  expect(run.error?.code).toBe(code);
  expect(run.output).toBeNull();
  const terminal = expectSingleTerminalAtEnd(events);
  expect(terminal.type).toBe('run.failed');
  expect(terminal.data.error, 'run.failed 的错误应与任务的 error 一致').toEqual(run.error);
  const messages = await api.messages(run.session_id);
  expect(
    messages.map(({ role, content }) => ({ role, content })),
    '没有输出完的回复不应写入会话消息',
  ).toEqual([{ role: 'user', content: input }]);
  return { run, events, receivedAt };
}

describe('第 4 步 执行器：一次普通回复', () => {
  it('事件依次为 run.started、若干 message.delta、message.completed、run.completed，序号从 1 连续', async () => {
    const { events } = await runToEnd(fixture().api, scenario('text'));
    expectContiguous(events);
    const types = typesOf(events);
    expect(types[0]).toBe('run.started');
    expect(types.slice(1, -2).every((type) => type === 'message.delta')).toBe(true);
    expect(types.slice(-2)).toEqual(['message.completed', 'run.completed']);
    expectSingleTerminalAtEnd(events);
  });

  it('message.delta 按顺序拼起来等于 message.completed 的内容，也等于任务的 output', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('text'));
    const deltas = ofType(events, 'message.delta');
    const completed = ofType(events, 'message.completed')[0];
    expect(deltas.map((event) => event.data.delta).join('')).toBe(LONG_TEXT);
    expect(completed?.data.content).toBe(LONG_TEXT);
    expect(new Set(deltas.map((event) => event.data.message_id))).toEqual(
      new Set([completed?.data.message_id]),
    );
    expect(run.output).toBe(LONG_TEXT);
  });

  it('请求模型时按规格组织请求：stream 为 true，并带 stream_options.include_usage: true 和三个内置工具', async () => {
    const marker = randomUUID();
    await runToEnd(fixture().api, scenario('default', marker));
    const response = await fetch(mockLlmUrl(`/_mock/requests?contains=${marker}`));
    const { requests } = (await response.json()) as {
      requests: {
        stream?: unknown;
        stream_options?: { include_usage?: unknown };
        tools?: { function?: { name?: string } }[];
      }[];
    };
    expect(requests, '模拟模型应收到这个任务的 1 次请求').toHaveLength(1);
    expect(requests[0]?.stream).toBe(true);
    expect(
      requests[0]?.stream_options?.include_usage,
      '请求体应带 stream_options.include_usage: true',
    ).toBe(true);
    expect((requests[0]?.tools ?? []).map((tool) => tool.function?.name).sort()).toEqual([
      'calculator',
      'save_note',
      'slow_task',
    ]);
  });

  it('收到 run.started 时查询任务，状态已经离开 queued（状态和事件在同一次持久化里完成）', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('default'));
    const stream = await api.openEvents(run.id);
    try {
      await readEvents(stream, { until: (event) => event.type === 'run.started' });
      expect((await api.getRun(run.id)).status).not.toBe('queued');
    } finally {
      stream.close();
    }
  });

  it('完成后任务为 completed：steps 为 1，ended_at 已填写，last_seq 等于最后一个事件的序号', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('default'));
    expect(run).toMatchObject({ status: 'completed', steps: 1, error: null });
    expect(run.ended_at).not.toBeNull();
    expect(run.last_seq).toBe(events.at(-1)?.seq);
  });

  it('模型的回复写入会话消息，id 与 message.completed 的 message_id 相同', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('default'));
    const messages = await fixture().api.messages(run.session_id);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1]).toMatchObject({
      id: ofType(events, 'message.completed')[0]?.data.message_id,
      content: run.output,
      run_id: run.id,
    });
  });

  it('终态事件发出后，服务端关闭事件流连接', async () => {
    const run = await fixture().api.createRun(scenario('default'));
    const stream = await fixture().api.openEvents(run.id);
    const events = await readUntilClosed(stream);
    expect(events.at(-1)?.type).toBe('run.completed');
  });

  it('前一个任务结束后，可以用同一个 session_id 发起新任务，会话消息按顺序累积', async () => {
    const api = fixture().api;
    const first = await runToEnd(api, scenario('default', '第一句'));
    const second = await runToEnd(api, scenario('default', '第二句'), {
      sessionId: first.run.session_id,
    });
    expect(second.run.session_id).toBe(first.run.session_id);
    const messages = await api.messages(first.run.session_id);
    expect(messages.map((message) => [message.role, message.run_id])).toEqual([
      ['user', first.run.id],
      ['assistant', first.run.id],
      ['user', second.run.id],
      ['assistant', second.run.id],
    ]);
  });

  it('收到的每个事件都已持久化：查询任务得到的 last_seq 不小于收到的序号', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('text'));
    const stream = await api.openEvents(run.id);
    let checked = 0;
    for (;;) {
      const [event] = await readEvents(stream, { until: () => true });
      if (event === undefined) break;
      const current = await api.getRun(run.id);
      expect(current.last_seq, `收到序号 ${event.seq} 时查询到的 last_seq`).toBeGreaterThanOrEqual(
        event.seq,
      );
      checked += 1;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('同一任务的多个订阅者各自收到完整、有序的事件', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('text'));
    const streams = await Promise.all([
      api.openEvents(run.id),
      api.openEvents(run.id),
      api.openEvents(run.id),
    ]);
    const results = await Promise.all(streams.map((stream) => readUntilClosed(stream)));
    for (const events of results) expectContiguous(events);
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it('客户端断开事件流后任务继续执行直到完成', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('text'));
    const stream = await api.openEvents(run.id);
    await readEvents(stream, { until: (_, all) => all.length >= 2 });
    stream.close();
    const ended = await api.waitForEnd(run.id);
    expect(ended.status).toBe('completed');
    expect(ended.output).toBe(LONG_TEXT);
  });
});

describe('第 4 步 执行器：会话并发', () => {
  it('前一个任务结束后，同一会话同时发起多个任务：只有一个返回 201，其余返回 409 session_busy', async () => {
    const api = fixture().api;
    // 先用一个任务建出会话并等它结束：没有执行器时任务一直未结束，会话一直忙，测不到并发发起
    const base = await api.createRun(scenario('default'));
    await api.waitForEnd(base.id);
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        api.request('POST', '/v1/runs', {
          body: { input: scenario('slow', `并发 ${index}`), session_id: base.session_id },
        }),
      ),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses, describeStatuses(responses, [201, 409], '应恰好一个 201，其余为 409')).toEqual(
      [201, 409, 409, 409, 409, 409, 409, 409],
    );
    for (const response of responses.filter((item) => item.status === 409)) {
      expect((response.body as { error: { code: string } }).error.code).toBe('session_busy');
    }
  });
});

describe('第 4 步 执行器：模型请求出错', () => {
  it('模型返回 429：任务 failed，错误码 llm_rate_limited，details.retry_after 为 1', async () => {
    const { run } = await expectFailure(fixture().api, 'rate-limit', 'llm_rate_limited');
    expect(run.error?.details).toEqual({ retry_after: 1 });
  });

  it('连不上模型服务：任务 failed，错误码 llm_error', async () => {
    await expectFailure(unreachableLlm().api, 'default', 'llm_error');
  });

  it('模型返回 500：任务 failed，错误码 llm_error', async () => {
    await expectFailure(fixture().api, 'server-error', 'llm_error');
  });

  it('模型的流在 [DONE] 之前断开：任务 failed，错误码 llm_stream_interrupted，已收到的文字照常推送', async () => {
    const { events } = await expectFailure(fixture().api, 'stream-cut', 'llm_stream_interrupted');
    expect(
      ofType(events, 'message.delta')
        .map((event) => event.data.delta)
        .join(''),
    ).toBe(Array.from(LONG_TEXT).slice(0, 12).join(''));
    expect(ofType(events, 'message.completed')).toHaveLength(0);
  });

  it('模型超过 LLM_TIMEOUT_MS 没有响应：任务 failed，错误码 llm_timeout', async () => {
    const { events, receivedAt } = await expectFailure(shortTimeout().api, 'hang', 'llm_timeout');
    // 从开始执行算起，不含排队和关闭连接的时间；超时设的是 0.8 秒
    expect(
      elapsedBetween(receivedAt, ofType(events, 'run.started')[0], events.at(-1)),
      '应在 LLM_TIMEOUT_MS 之后很快判定超时',
    ).toBeLessThan(4000);
  });

  it('LLM_TIMEOUT_MS 覆盖读取整个流：流式回复总时长超过它也算超时', async () => {
    // slow 场景总时长约 15 秒，超过 800 毫秒的限制
    await expectFailure(shortTimeout().api, 'slow', 'llm_timeout');
  });
});
