import { describe, expect, it } from 'vitest';
import { QUEUED_LIMIT_MS, type RunEvent } from '../src/harness/api.ts';
import {
  expectContiguous,
  expectSingleTerminalAtEnd,
  ofType,
  readEvents,
  typesOf,
} from '../src/harness/events.ts';
import {
  callTool,
  chunk,
  DONE,
  elapsedBetween,
  rawStream,
  runToEnd,
  runUntil,
  scenario,
  useTarget,
} from '../src/harness/fixtures.ts';

const fixture = useTarget();
const shortToolTimeout = useTarget({ env: { TOOL_TIMEOUT_MS: '500' } });

/** 工具相关的事件，按 call_id 分组前先确认每个调用的 tool.requested 在最前面。 */
function toolEvents(events: RunEvent[]): RunEvent[] {
  return events.filter((event) => event.type.startsWith('tool.'));
}

async function expectToolFailureThenCompleted(scenarioName: string, code: string) {
  const { run, events } = await runToEnd(fixture().api, scenario(scenarioName));
  expect(run.status, '工具失败不影响任务继续').toBe('completed');
  expect(run.steps).toBe(2);
  const tools = toolEvents(events);
  expect(typesOf(tools)).toEqual(['tool.requested', 'tool.failed']);
  expect(tools[1]?.data).toMatchObject({ call_id: tools[0]?.data.call_id, error: { code } });
  return { run, events, tools };
}

describe('第 5 步 工具：自动执行', () => {
  it('自动执行的工具依次产生 tool.requested、tool.completed，任务在下一步完成', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('tool-auto'));
    expectContiguous(events);
    expectSingleTerminalAtEnd(events);
    expect(run).toMatchObject({ status: 'completed', steps: 2, output: '1+2 的计算结果是 3。' });
    const tools = toolEvents(events);
    expect(typesOf(tools)).toEqual(['tool.requested', 'tool.completed']);
    expect(tools[0]?.data).toMatchObject({ name: 'calculator', arguments: { expression: '1+2' } });
    expect(tools[1]?.data).toEqual({ call_id: tools[0]?.data.call_id, result: { value: 3 } });
  });

  it('工具结果写入 tool 消息：tool_call_id、tool_name 与事件一致，content 是结果的 JSON', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('tool-auto'));
    const messages = await fixture().api.messages(run.session_id);
    expect(messages.map((message) => message.role)).toEqual(['user', 'tool', 'assistant']);
    const callId = ofType(events, 'tool.requested')[0]?.data.call_id;
    expect(messages[1]).toMatchObject({
      tool_call_id: callId,
      tool_name: 'calculator',
      run_id: run.id,
    });
    expect(JSON.parse(messages[1]!.content)).toEqual({ value: 3 });
  });

  it('多步工具调用：每步一次模型请求，steps 为 3', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('multi-tool'));
    expect(run).toMatchObject({ status: 'completed', steps: 3, output: '第二次计算结果是 12。' });
    expect(ofType(events, 'tool.completed').map((event) => event.data.result)).toEqual([
      { value: 3 },
      { value: 12 },
    ]);
  });

  it('超过 8 步仍在调用工具：第 9 次请求前任务 failed（max_steps_exceeded），steps 为 8', async () => {
    // 8 步要请求 8 次模型、执行 8 次工具，比单次回复多留时间；排队时间另算
    const { run, events } = await runToEnd(fixture().api, scenario('tool-loop'), {
      timeoutMs: 15_000 + QUEUED_LIMIT_MS,
    });
    expect(run).toMatchObject({
      status: 'failed',
      steps: 8,
      error: { code: 'max_steps_exceeded' },
    });
    expect(ofType(events, 'tool.completed')).toHaveLength(8);
    expectSingleTerminalAtEnd(events);
  });

  it('模型按 index 分片返回参数且带未知字段：服务按 index 拼出完整参数并忽略未知字段', async () => {
    const { run, events } = await runToEnd(fixture().api, scenario('vendor-quirks'));
    expect(
      run,
      `任务应正常完成；常见原因：不按 index 拼接参数、遇到 choices 为空的用量分片报错、不认识 obfuscation 等字段。任务的错误：${JSON.stringify(run.error)}`,
    ).toMatchObject({ status: 'completed', output: '(1+2)*3 的计算结果是 9。' });
    expect(ofType(events, 'tool.requested')[0]?.data).toMatchObject({
      name: 'calculator',
      arguments: { expression: '(1+2)*3' },
    });
  });
});

describe('第 5 步 工具：失败后任务继续', () => {
  it('参数的字符串里有落单的代理项转义：和不是合法 JSON 一样处理，不会存进乱码', async () => {
    const args = '{"title":"\\ud83d","content":"正文"}';
    const { run, events } = await runToEnd(fixture().api, callTool('save_note', args));
    expect(ofType(events, 'tool.requested')[0]?.data).toMatchObject({
      arguments: null,
      raw_arguments: args,
    });
    expect(ofType(events, 'tool.failed')[0]?.data).toMatchObject({
      error: { code: 'invalid_tool_arguments' },
    });
    expect(run.status).toBe('completed');
  });

  it('参数不是合法 JSON：tool.requested 的 arguments 为 null 并带 raw_arguments，随后 tool.failed（invalid_tool_arguments）', async () => {
    const { tools } = await expectToolFailureThenCompleted(
      'bad-arguments',
      'invalid_tool_arguments',
    );
    expect(tools[0]?.data).toMatchObject({
      name: 'calculator',
      arguments: null,
      raw_arguments: '{"expression": "1+',
    });
  });

  it('参数是合法 JSON 但不符合工具的参数 Schema：tool.failed（invalid_tool_arguments）', async () => {
    const { tools } = await expectToolFailureThenCompleted(
      'wrong-arguments',
      'invalid_tool_arguments',
    );
    expect(tools[0]?.data.arguments).toEqual({ expr: '1+2' });
  });

  it('调用不存在的工具或模型没给工具名：tool.failed（unknown_tool）', async () => {
    await expectToolFailureThenCompleted('unknown-tool', 'unknown_tool');

    const { run, tools } = await expectToolFailureThenCompleted(
      'missing-tool-name',
      'unknown_tool',
    );
    expect(tools[0]?.data).toMatchObject({ name: '', arguments: {} });
    expect(run.output).toBe('工具执行失败。');
    const messages = await fixture().api.messages(run.session_id);
    expect(messages.map((message) => message.role)).toEqual(['user', 'tool', 'assistant']);
    expect(messages[1]).toMatchObject({
      tool_call_id: tools[0]?.data.call_id,
      tool_name: tools[0]?.data.name,
    });
    expect(JSON.parse(messages[1]!.content)).toMatchObject({
      error: { code: tools[1]?.data.error?.code },
    });
  });

  it('工具执行出错（除以零）：tool.failed（tool_error）', async () => {
    await expectToolFailureThenCompleted('tool-error', 'tool_error');
  });

  it('失败的工具结果以 {"error": …} 写入 tool 消息，错误码与 tool.failed 一致', async () => {
    const { run } = await expectToolFailureThenCompleted('unknown-tool', 'unknown_tool');
    const messages = await fixture().api.messages(run.session_id);
    const tool = messages.find((message) => message.role === 'tool');
    expect(JSON.parse(tool!.content)).toMatchObject({ error: { code: 'unknown_tool' } });
  });

  it('工具执行超过 TOOL_TIMEOUT_MS：tool.failed（tool_timeout）后任务 failed（tool_timeout）', async () => {
    const { run, events, receivedAt } = await runToEnd(
      shortToolTimeout().api,
      scenario('slow-tool'),
    );
    expect(run).toMatchObject({ status: 'failed', error: { code: 'tool_timeout' } });
    expect(typesOf(toolEvents(events))).toEqual(['tool.requested', 'tool.failed']);
    expect(ofType(events, 'tool.failed')[0]?.data.error?.code).toBe('tool_timeout');
    expectSingleTerminalAtEnd(events);
    // 从开始调用工具算起，不含排队和关闭连接的时间；slow_task 要 5 秒，超时设的是 0.5 秒
    expect(
      elapsedBetween(
        receivedAt,
        ofType(events, 'tool.requested')[0],
        ofType(events, 'tool.failed')[0],
      ),
      '应在超时后立即判定失败，而不是等工具执行完',
    ).toBeLessThan(4000);
  });
});

describe('第 5 步 工具：一次返回多个工具调用', () => {
  it('同一次回复既有文字又有两个调用、参数分片交错：文字照常成为消息，参数各自拼完整', async () => {
    const api = fixture().api;
    const call = (index: number, args: string, head: Record<string, unknown> = {}) => ({
      index,
      ...head,
      function: { ...(head.id === undefined ? {} : { name: 'calculator' }), arguments: args },
    });
    const { run, events } = await runToEnd(
      api,
      rawStream([
        chunk({ role: 'assistant', content: '我来' }),
        chunk({ content: '算一下' }),
        chunk({ tool_calls: [call(0, '{"expr', { id: 'model_a' })] }),
        chunk({ tool_calls: [call(1, '{"expression":', { id: 'model_b' })] }),
        chunk({ tool_calls: [call(0, 'ession":"1+1"}'), call(1, '"2*')] }),
        chunk({ tool_calls: [call(1, '5"}')] }),
        chunk({}, 'tool_calls'),
        DONE,
      ]),
    );
    expect(run).toMatchObject({ status: 'completed', steps: 2, output: '完成' });
    expect(ofType(events, 'message.completed').map((event) => event.data.content)).toEqual([
      '我来算一下',
      '完成',
    ]);
    expect(ofType(events, 'tool.requested').map((event) => event.data.arguments)).toEqual([
      { expression: '1+1' },
      { expression: '2*5' },
    ]);
    expect(ofType(events, 'tool.completed').map((event) => event.data.result)).toEqual([
      { value: 2 },
      { value: 10 },
    ]);
    const text = events.findIndex((event) => event.type === 'message.completed');
    expect(text, '文字结束后才处理工具调用').toBeLessThan(
      events.findIndex((event) => event.type === 'tool.requested'),
    );
    const messages = await api.messages(run.session_id);
    expect(messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'tool',
      'assistant',
    ]);
    expect(messages[1]).toMatchObject({
      id: ofType(events, 'message.completed')[0]?.data.message_id,
      content: '我来算一下',
    });
  });

  it('按 index 逐个处理：前一个有结果后才处理下一个，需要确认的在轮到它时才请求确认', async () => {
    const api = fixture().api;
    const { run, stream, events } = await runUntil(
      api,
      scenario('parallel-tools'),
      'tool.approval_required',
    );
    try {
      const tools = toolEvents(events);
      expect(typesOf(tools)).toEqual([
        'tool.requested',
        'tool.completed',
        'tool.requested',
        'tool.approval_required',
      ]);
      expect(tools.map((event) => event.data.name ?? null)).toEqual([
        'calculator',
        null,
        'save_note',
        'save_note',
      ]);
      expect(tools[1]?.data.call_id).toBe(tools[0]?.data.call_id);
      expect(tools[3]?.data.call_id).toBe(tools[2]?.data.call_id);
      const waiting = await api.getRun(run.id);
      expect(waiting.status).toBe('waiting_approval');
      expect(waiting.steps, '还有调用没有结果时不应发起下一次模型请求').toBe(1);

      await api.approve(run.id, tools[2]!.data.call_id!);
      const rest = await readEvents(stream);
      expect(typesOf(toolEvents(rest))).toEqual(['tool.approval_resolved', 'tool.completed']);
      const all = [...events, ...rest];
      expectContiguous(all);
      // 全部工具有结果之后才有第二次模型回复
      const lastTool = all.findLastIndex((event) => event.type.startsWith('tool.'));
      const firstText = all.findIndex((event) => event.type === 'message.delta');
      expect(firstText).toBeGreaterThan(lastTool);
      const ended = await api.getRun(run.id);
      expect(ended).toMatchObject({
        status: 'completed',
        steps: 2,
        output: '计算结果是 3，笔记已保存。',
      });
    } finally {
      stream.close();
    }
  });
});
