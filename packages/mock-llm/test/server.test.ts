import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_REPLY,
  DONE_REPLY,
  LONG_TEXT,
  scenarioNames,
  startMockLlm,
  type MockLlmServer,
} from '../src/index.ts';

let server: MockLlmServer;
beforeAll(async () => {
  server = await startMockLlm();
});
afterAll(async () => {
  await server.close();
});

interface ToolCallDelta {
  index: number;
  id?: string;
  type?: string;
  function: { name?: string; arguments?: string };
}

interface Chunk {
  id: string;
  object: string;
  model: string;
  choices: {
    index: number;
    delta: { role?: string; content?: string | null; tool_calls?: ToolCallDelta[] };
    finish_reason: string | null;
  }[];
  usage?: Record<string, number> | null;
  obfuscation?: string;
}

interface ErrorBody {
  error: { message: string; type: string; param: null; code: string | null };
}

interface Completion {
  object: string;
  choices: {
    finish_reason: string;
    message: { tool_calls: { function: { name: string } }[] };
  }[];
}

interface Message {
  role: string;
  content: string | null;
  tool_call_id?: string;
  tool_calls?: { id?: string; type: string; function: { name: string; arguments: string } }[];
}

function user(text: string): Message {
  return { role: 'user', content: text };
}
/** 发起了工具调用的 assistant 消息；调用的编号由 withToolCalls 按后面的工具结果补上。 */
const assistant: Message = { role: 'assistant', content: null };
function tool(content: unknown, toolCallId = 'call_mock_1_0'): Message {
  return { role: 'tool', content: JSON.stringify(content), tool_call_id: toolCallId };
}

/** 各场景会用到的工具。 */
const tools = [
  'calculator',
  'save_note',
  'slow_task',
  'get_weather',
  'calculate_bill',
  'request_ticket',
].map(defineTool);

function defineTool(name: string) {
  return { type: 'function', function: { name, parameters: { type: 'object', properties: {} } } };
}

/** 给每条 assistant 占位消息补上工具调用，编号取自紧跟着它的工具结果。 */
function withToolCalls(messages: readonly Message[]): Message[] {
  return messages.map((message, index) => {
    if (message !== assistant) return message;
    const after = messages.slice(index + 1);
    const end = after.findIndex(({ role }) => role !== 'tool');
    const results = end === -1 ? after : after.slice(0, end);
    return {
      ...message,
      tool_calls: results.map(({ tool_call_id: id }) => ({
        id,
        type: 'function',
        function: { name: 'calculator', arguments: '{}' },
      })),
    };
  });
}

async function post(body: unknown): Promise<Response> {
  return fetch(`${server.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer anything' },
    body: JSON.stringify(body),
  });
}

interface StreamResult {
  raw: string;
  chunks: Chunk[];
  done: boolean;
}

async function stream(
  messages: Message[],
  extra: Record<string, unknown> = {},
): Promise<StreamResult> {
  const response = await post({
    model: 'mock',
    stream: true,
    messages: withToolCalls(messages),
    tools,
    ...extra,
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  let raw = '';
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }
  } catch {
    // stream-cut 场景连接被直接断开，已经读到的内容保留在 raw 里
  }
  const datas = raw
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => block.slice('data: '.length));
  const done = datas.at(-1) === '[DONE]';
  const chunks = datas.filter((data) => data !== '[DONE]').map((data) => JSON.parse(data) as Chunk);
  return { raw, chunks, done };
}

function contentOf(chunks: Chunk[]): string {
  return chunks.map((chunk) => chunk.choices[0]?.delta.content ?? '').join('');
}

function toolCallsOf(chunks: Chunk[]): ToolCallDelta[] {
  return chunks.flatMap((chunk) => chunk.choices[0]?.delta.tool_calls ?? []);
}

function argumentsOf(chunks: Chunk[]): string {
  return toolCallsOf(chunks)
    .map((call) => call.function.arguments ?? '')
    .join('');
}

function finishReasonOf(chunks: Chunk[]): string | null | undefined {
  return chunks.findLast((chunk) => chunk.choices.length > 0)?.choices[0]?.finish_reason;
}

function deltaContents(chunks: Chunk[]): (string | null | undefined)[] {
  return chunks.map((chunk) => chunk.choices[0]?.delta.content);
}

function splitEvery(text: string, size: number): string[] {
  const characters = Array.from(text);
  const result: string[] = [];
  for (let i = 0; i < characters.length; i += size)
    result.push(characters.slice(i, i + size).join(''));
  return result;
}

describe('基础接口', () => {
  it('GET /healthz 返回 200', async () => {
    const response = await fetch(`${server.url}/healthz`);
    expect(response.status).toBe(200);
  });

  it('GET /v1/models 列出 mock 模型', async () => {
    const body = (await (await fetch(`${server.baseUrl}/models`)).json()) as {
      data: { id: string }[];
    };
    expect(body.data[0]?.id).toBe('mock');
  });

  it('请求体不是 JSON 时返回 400', async () => {
    const response = await fetch(`${server.baseUrl}/chat/completions`, {
      method: 'POST',
      body: '{',
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ErrorBody).error.type).toBe('invalid_request_error');
  });

  it('未知场景返回 400 并说明场景名', async () => {
    const response = await post({ messages: [user('[[scenario:nope]]')] });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ErrorBody).error.message).toContain('nope');
  });

  it('不存在的接口返回 404', async () => {
    expect((await fetch(`${server.url}/v1/other`)).status).toBe(404);
  });
});

describe('流式格式', () => {
  it('无标记时返回默认回复：第一片带 role，每 2 字一片，最后一片带 stop，再发 [DONE]', async () => {
    const { chunks, done } = await stream([user('你好')]);
    expect(done).toBe(true);
    expect(chunks[0]?.choices[0]?.delta).toEqual({ role: 'assistant', content: '' });
    expect(deltaContents(chunks.slice(1, -1))).toEqual(splitEvery(DEFAULT_REPLY, 2));
    expect(chunks.at(-1)?.choices[0]).toMatchObject({ delta: {}, finish_reason: 'stop' });
    for (const chunk of chunks) {
      expect(chunk).toMatchObject({ object: 'chat.completion.chunk', model: 'mock' });
      expect(chunk).not.toHaveProperty('obfuscation');
    }
  });

  it('同一次请求的分片 id 相同，重复请求结果完全相同', async () => {
    const first = await stream([user('[[scenario:tool-auto]] 算一下')]);
    const second = await stream([user('[[scenario:tool-auto]] 算一下')]);
    expect(new Set(first.chunks.map((chunk) => chunk.id)).size).toBe(1);
    expect(second.raw).toBe(first.raw);
  });

  it('include_usage 为 true 时在 [DONE] 前多一个 choices 为空的用量分片', async () => {
    const { chunks, done } = await stream([user('你好')], {
      stream_options: { include_usage: true },
    });
    expect(done).toBe(true);
    const last = chunks.at(-1);
    expect(last?.choices).toEqual([]);
    expect(last?.usage).toMatchObject({ completion_tokens: Array.from(DEFAULT_REPLY).length });
    expect(chunks.slice(0, -1).every((chunk) => !('usage' in chunk))).toBe(true);
  });

  it('场景标记只看最后一条 user 消息，步骤从它之后的 assistant 消息数算起', async () => {
    const history = [
      user('[[scenario:tool-auto]]'),
      assistant,
      tool({ value: 3 }),
      { role: 'assistant', content: '1+2 的计算结果是 3。' },
    ];
    const { chunks } = await stream([...history, user('[[scenario:tool-auto]] 再算一次')]);
    expect(toolCallsOf(chunks)[0]?.function.name).toBe('calculator');
  });
});

describe('各场景', () => {
  it('text：约 200 字的段落，每 4 字一片', async () => {
    const { chunks, done } = await stream([user('[[scenario:text]]')]);
    expect(done).toBe(true);
    expect(Array.from(LONG_TEXT).length).toBeGreaterThanOrEqual(180);
    expect(Array.from(LONG_TEXT).length).toBeLessThanOrEqual(220);
    expect(deltaContents(chunks.slice(1, -1))).toEqual(splitEvery(LONG_TEXT, 4));
  });

  it('slow：内容同 text，相邻分片间隔约 300 ms', async () => {
    const response = await post({ stream: true, messages: [user('[[scenario:slow]]')] });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const times: number[] = [];
    let buffer = '';
    while (times.length < 4) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += new TextDecoder().decode(value);
      const count = buffer.split('\n\n').length - 1;
      while (times.length < count) times.push(performance.now());
    }
    await reader.cancel();
    expect(times[3]! - times[2]!).toBeGreaterThanOrEqual(250);
  });

  it('tool-auto：第 1 步调用 calculator，第 2 步按工具结果回复', async () => {
    const first = await stream([user('[[scenario:tool-auto]]')]);
    const calls = toolCallsOf(first.chunks);
    expect(calls[0]).toEqual({
      index: 0,
      id: 'call_mock_1_0',
      type: 'function',
      function: { name: 'calculator', arguments: '' },
    });
    expect(calls.slice(1).every((call) => Object.keys(call).join() === 'index,function')).toBe(
      true,
    );
    expect(argumentsOf(first.chunks)).toBe('{"expression":"1+2"}');
    expect(finishReasonOf(first.chunks)).toBe('tool_calls');

    const second = await stream([user('[[scenario:tool-auto]]'), assistant, tool({ value: 3 })]);
    expect(contentOf(second.chunks)).toBe('1+2 的计算结果是 3。');
    expect(finishReasonOf(second.chunks)).toBe('stop');
  });

  it('tool-approval：第 2 步按工具结果回复「已保存」或「已取消保存」', async () => {
    const first = await stream([user('[[scenario:tool-approval]]')]);
    expect(toolCallsOf(first.chunks)[0]?.function.name).toBe('save_note');
    const saved = await stream([
      user('[[scenario:tool-approval]]'),
      assistant,
      tool({ note_id: 'n1' }),
    ]);
    expect(contentOf(saved.chunks)).toBe('已保存');
    const rejected = await stream([
      user('[[scenario:tool-approval]]'),
      assistant,
      tool({ error: { code: 'tool_rejected', message: '用户拒绝' } }),
    ]);
    expect(contentOf(rejected.chunks)).toBe('已取消保存');
  });

  describe('travel-note', () => {
    const request = user('[[scenario:travel-note]] 请核对上海差旅住宿费，并保存核对笔记。');
    const title = '上海差旅费用核对';
    const content =
      '上海住宿 680 元/晚，上限 650 元/晚，超出 30 元，需补充超标说明。\n' +
      '依据：《差旅管理办法》第 4.2 条（示例资料）。';

    it('请求保存带示例依据的核对笔记，收到保存结果后返回正文', async () => {
      const first = await stream([request]);
      expect(toolCallsOf(first.chunks)[0]).toMatchObject({
        id: 'call_mock_1_0',
        function: { name: 'save_note' },
      });
      expect(JSON.parse(argumentsOf(first.chunks))).toEqual({ title, content });
      expect(finishReasonOf(first.chunks)).toBe('tool_calls');
      const saved = await stream([request, assistant, tool({ note_id: 'note_1' })]);
      expect(contentOf(saved.chunks)).toBe(`已保存笔记「${title}」。\n\n${content}`);
      expect(finishReasonOf(saved.chunks)).toBe('stop');
    });

    it('拒绝审批后提示未保存，并结束回复', async () => {
      const rejected = await stream([
        request,
        assistant,
        tool({ error: { code: 'tool_rejected', message: '用户拒绝执行这个工具调用' } }),
      ]);
      expect(contentOf(rejected.chunks)).toBe(`审批已拒绝，未保存「${title}」。`);
      expect(finishReasonOf(rejected.chunks)).toBe('stop');
    });

    it('结果缺少有效笔记 ID 时不确认保存，也不读取其他调用的结果', async () => {
      const unconfirmed = await stream([
        request,
        assistant,
        tool({ note_id: 'note_1' }, 'call_mock_1_1'),
        tool({ note_id: '' }),
      ]);
      expect(contentOf(unconfirmed.chunks)).toBe(`未能确认「${title}」已保存。`);
      expect(finishReasonOf(unconfirmed.chunks)).toBe('stop');
    });
  });

  describe('task-ticket', () => {
    const plan = { title: '上海住宿超标复核🧾', description: '请补充说明。', scenario: 'slow' };
    const marker = '[[scenario:task-ticket]] ';
    const encode = (body: unknown) =>
      marker + Buffer.from(JSON.stringify(body)).toString('base64url');
    const input = encode(plan);

    it('从内部计划发起一次工单审批，批准后只回复提交授权', async () => {
      const first = await stream([user(input)]);
      expect(toolCallsOf(first.chunks).filter((call) => call.id)).toHaveLength(1);
      expect(toolCallsOf(first.chunks)[0]?.function.name).toBe('request_ticket');
      expect(JSON.parse(argumentsOf(first.chunks))).toEqual(plan);

      const next = await stream([user(input), assistant, tool({ approved: true })]);
      expect(toolCallsOf(next.chunks)).toEqual([]);
      expect(contentOf(next.chunks)).toBe('工单申请已获准提交，处理状态请查看任务中心。');
    });

    it.each([
      ['没有审批结果', { approved: false }],
      ['工具拒绝', { error: { code: 'tool_rejected' } }],
    ])('%s时回复未获批准', async (_case, result) => {
      const reply = await stream([user(input), assistant, tool(result)]);
      expect(contentOf(reply.chunks)).toBe('工单申请未获批准。');
    });

    it.each([
      ['缺少计划', marker.trimEnd()],
      ['混合普通输入', '示例 ' + input],
      ['编码带填充', input + '='],
      ['额外字段', encode({ ...plan, approved: true })],
      ['标题未清理', encode({ ...plan, title: ' ' + plan.title })],
      ['标题过长', encode({ ...plan, title: '🧾'.repeat(81) })],
      ['说明过长', encode({ ...plan, description: '长'.repeat(501) })],
      ['场景未知', encode({ ...plan, scenario: 'fake' })],
    ])('拒绝无效内部计划（%s）', async (_case, invalidInput) => {
      const response = await post({ messages: [user(invalidInput)] });
      expect(response.status).toBe(400);
      expect(((await response.json()) as ErrorBody).error.code).toBe('invalid_request');
    });
  });

  describe('knowledge-note', () => {
    const marker = '[[scenario:knowledge-note]] ';
    const quote = '🕒 周末支持时间为 9 至 18 点。';
    const start = 5;
    const end = start + Array.from(quote).length;
    const citation = {
      sourceId: 'src_1',
      title: '值班手册',
      version: 2,
      chunkId: 'c-2',
      start,
      end,
      quote,
    };
    const plan = {
      answerId: 'ans_1',
      question: '周末几点能联系到支持？',
      tool: 'save_note',
      arguments: {
        title: '编辑后的值班标题🕒',
        content: `${quote}\n\n来源\n- 值班手册（第 2 版，src_1，字符 ${start}–${end}）`,
      },
      citations: [citation],
    };
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
    const requestText = marker + encode(plan);
    const request = user(requestText);

    it('按计划的最终标题和带出处的正文发出一次 save_note，旧一轮的工具结果不影响新请求', async () => {
      const history = [
        user(marker + encode({ ...plan, arguments: { ...plan.arguments, title: '旧标题' } })),
        assistant,
        tool({ note_id: 'note_previous' }),
        { role: 'assistant', content: '知识笔记已保存。' },
      ];
      const first = await stream([...history, request]);
      expect(toolCallsOf(first.chunks).filter((call) => call.id)).toEqual([
        {
          index: 0,
          id: 'call_mock_1_0',
          type: 'function',
          function: { name: 'save_note', arguments: '' },
        },
      ]);
      expect(JSON.parse(argumentsOf(first.chunks))).toEqual(plan.arguments);
      expect(contentOf(first.chunks)).toBe('');
      expect(finishReasonOf(first.chunks)).toBe('tool_calls');

      const next = await stream([...history, user('下一轮普通输入')]);
      expect(toolCallsOf(next.chunks)).toEqual([]);
      expect(contentOf(next.chunks)).toBe(DEFAULT_REPLY);
    });

    it.each([
      [tool({ note_id: 'note_1' }), '知识笔记已保存。'],
      [tool({ error: { code: 'tool_rejected' } }), '审批已拒绝，未保存知识笔记。'],
      [tool({ error: { code: 'tool_error' } }), '未能确认知识笔记已保存。'],
      [tool({ note_id: '' }), '未能确认知识笔记已保存。'],
      [tool({ note_id: 'note_1' }, 'call_mock_1_1'), '未能确认知识笔记已保存。'],
    ])('根据当前调用的结果给出简短状态回复（%j）', async (result, expected) => {
      const { chunks } = await stream([request, assistant, result]);
      expect(contentOf(chunks)).toBe(expected);
      expect(finishReasonOf(chunks)).toBe('stop');
      expect(toolCallsOf(chunks)).toEqual([]);
    });

    it.each([
      ['标记后缺少计划', marker.trimEnd()],
      ['混合场景', '[[scenario:tool-approval]] ' + requestText],
      ['标记前有空格', ' ' + requestText],
      ['编码有填充', requestText + '='],
      ['编码含换行', requestText + '\n'],
      ['编码过长', marker + 'a'.repeat(8000)],
      ['无效 UTF-8', marker + Buffer.from([0xff]).toString('base64url')],
      ['无效 JSON', marker + Buffer.from('{').toString('base64url')],
      [
        '重复字段',
        marker +
          Buffer.from(`{"tool":"calculator",${JSON.stringify(plan).slice(1)}`).toString(
            'base64url',
          ),
      ],
      ['额外字段', marker + encode({ ...plan, tool_calls: [] })],
      ['不支持的工具', marker + encode({ ...plan, tool: 'calculator' })],
      ['无效的回答 ID', marker + encode({ ...plan, answerId: 'bad/id' })],
      ['空问题', marker + encode({ ...plan, question: '  ' })],
      ['无效参数对象', marker + encode({ ...plan, arguments: [] })],
      [
        '标题过长',
        marker + encode({ ...plan, arguments: { ...plan.arguments, title: '🕒'.repeat(81) } }),
      ],
      [
        '正文过长',
        marker + encode({ ...plan, arguments: { ...plan.arguments, content: 'x'.repeat(1000) } }),
      ],
      [
        '标题出现单独代理码位',
        marker + encode({ ...plan, arguments: { ...plan.arguments, title: '\uD800' } }),
      ],
      ['缺少引用', marker + encode({ ...plan, citations: [] })],
      ['无效的引用版本', marker + encode({ ...plan, citations: [{ ...citation, version: 0 }] })],
      [
        '引用区间超过原文上限',
        marker +
          encode({
            ...plan,
            citations: [{ ...citation, start: 32_000, end: 32_000 + end - start }],
          }),
      ],
      [
        '引用长度用 UTF-16 单元计数',
        marker + encode({ ...plan, citations: [{ ...citation, end: start + quote.length }] }),
      ],
    ])('拒绝%s，且不返回工具调用', async (_, content) => {
      const response = await post({ messages: [user(content)], stream: true });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: {
          message: '知识笔记计划格式不合法',
          type: 'invalid_request_error',
          param: null,
          code: 'invalid_request',
        },
      });
    });

    it('不接受拼接分段内容得到的内部计划', async () => {
      const response = await post({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: marker },
              { type: 'text', text: encode(plan) },
            ],
          },
        ],
      });
      expect(response.status).toBe(400);
    });
  });

  it('multi-tool：第 1、2 步各调用一次 calculator，第 3 步回复', async () => {
    const base = [user('[[scenario:multi-tool]]')];
    expect(argumentsOf((await stream(base)).chunks)).toBe('{"expression":"1+2"}');
    const step2 = [...base, assistant, tool({ value: 3 })];
    expect(argumentsOf((await stream(step2)).chunks)).toBe('{"expression":"3*4"}');
    const step3 = await stream([...step2, assistant, tool({ value: 12 })]);
    expect(contentOf(step3.chunks)).toBe('第二次计算结果是 12。');
  });

  it('tool-loop：每一步都调用 calculator', async () => {
    const messages: Message[] = [user('[[scenario:tool-loop]]')];
    for (let step = 1; step <= 9; step += 1) {
      const { chunks } = await stream(messages);
      expect(toolCallsOf(chunks)[0]?.function.name).toBe('calculator');
      messages.push(assistant, tool({ value: 2 }));
    }
  });

  it('slow-tool：第 1 步调用 slow_task，参数为 5 秒', async () => {
    const { chunks } = await stream([user('[[scenario:slow-tool]]')]);
    expect(toolCallsOf(chunks)[0]?.function.name).toBe('slow_task');
    expect(argumentsOf(chunks)).toBe('{"seconds":5}');
  });

  it('stream-cut：发出 3 个文字分片后断开，不发 [DONE]', async () => {
    const { chunks, done } = await stream([user('[[scenario:stream-cut]]')]);
    expect(done).toBe(false);
    expect(deltaContents(chunks.slice(1))).toEqual(splitEvery(LONG_TEXT, 4).slice(0, 3));
  });

  it('hang：返回响应头后不再发送数据', async () => {
    const response = await post({ stream: true, messages: [user('[[scenario:hang]]')] });
    expect(response.status).toBe(200);
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const result = await Promise.race([
      reader.read().then(() => 'data'),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 300)),
    ]);
    expect(result).toBe('timeout');
    await reader.cancel();
  });

  it('rate-limit：返回 429、Retry-After: 1 和 rate_limit_error', async () => {
    const response = await post({ stream: true, messages: [user('[[scenario:rate-limit]]')] });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(await response.json()).toMatchObject({
      error: { type: 'rate_limit_error', param: null },
    });
  });

  it('server-error：返回 500 和 server_error', async () => {
    const response = await post({ stream: true, messages: [user('[[scenario:server-error]]')] });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { type: 'server_error', param: null } });
  });

  it('bad-arguments：calculator 的参数是不完整的 JSON，第 2 步回复', async () => {
    const { chunks } = await stream([user('[[scenario:bad-arguments]]')]);
    expect(() => JSON.parse(argumentsOf(chunks)) as unknown).toThrow();
    const second = await stream([
      user('[[scenario:bad-arguments]]'),
      assistant,
      tool({ error: { code: 'invalid_tool_arguments' } }),
    ]);
    expect(finishReasonOf(second.chunks)).toBe('stop');
  });

  it('wrong-arguments：calculator 的参数是合法 JSON 但字段不对', async () => {
    const { chunks } = await stream([user('[[scenario:wrong-arguments]]')]);
    expect(JSON.parse(argumentsOf(chunks))).toEqual({ expr: '1+2' });
  });

  it('unknown-tool：调用不存在的工具 get_weather', async () => {
    const { chunks } = await stream([user('[[scenario:unknown-tool]]')]);
    expect(toolCallsOf(chunks)[0]?.function.name).toBe('get_weather');
  });

  it('missing-tool-name：工具调用的所有分片都省略 function.name', async () => {
    const { chunks, done } = await stream([user('[[scenario:missing-tool-name]]')], {
      stream_options: { include_usage: true },
    });
    for (const call of toolCallsOf(chunks)) expect(call.function).not.toHaveProperty('name');
    expect(argumentsOf(chunks)).toBe('{}');
    expect(chunks.at(-1)?.usage?.completion_tokens).toBe(2);
    expect(finishReasonOf(chunks)).toBe('tool_calls');
    expect(done).toBe(true);
  });

  it('tool-error：calculator 计算 1/0', async () => {
    const { chunks } = await stream([user('[[scenario:tool-error]]')]);
    expect(argumentsOf(chunks)).toBe('{"expression":"1/0"}');
  });

  it('parallel-tools：一次返回 index 0 的 calculator 和 index 1 的 save_note，第 2 步按两个结果回复', async () => {
    const { chunks } = await stream([user('[[scenario:parallel-tools]]')]);
    const calls = toolCallsOf(chunks);
    const heads = calls.filter((call) => 'id' in call);
    expect(heads.map((call) => [call.index, call.function.name])).toEqual([
      [0, 'calculator'],
      [1, 'save_note'],
    ]);
    expect(finishReasonOf(chunks)).toBe('tool_calls');
    const second = await stream([
      user('[[scenario:parallel-tools]]'),
      assistant,
      tool({ value: 3 }, 'call_mock_1_0'),
      tool({ note_id: 'n1' }, 'call_mock_1_1'),
    ]);
    expect(contentOf(second.chunks)).toBe('计算结果是 3，笔记已保存。');
  });

  it('parallel-tools：工具结果按 tool_call_id 对应，不按回传的先后顺序', async () => {
    const reversed = await stream([
      user('[[scenario:parallel-tools]]'),
      assistant,
      tool({ error: { code: 'tool_rejected', message: '拒绝' } }, 'call_mock_1_1'),
      tool({ value: 3 }, 'call_mock_1_0'),
    ]);
    expect(contentOf(reversed.chunks)).toBe('计算结果是 3，笔记没有保存。');
  });

  it('vendor-quirks：每片带 obfuscation，参数至少 3 片，id 和 name 只在第一片', async () => {
    const { chunks, done } = await stream([user('[[scenario:vendor-quirks]]')]);
    expect(done).toBe(true);
    expect(chunks.every((chunk) => typeof chunk.obfuscation === 'string')).toBe(true);
    // 没有要求用量也会发用量分片，保证调用方一定会遇到 choices 为空的分片
    expect(chunks.at(-1)?.choices).toEqual([]);
    expect(typeof chunks.at(-1)?.usage?.total_tokens).toBe('number');
    expect(chunks.slice(0, -1).some((chunk) => 'usage' in chunk)).toBe(false);
    const calls = toolCallsOf(chunks);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls[0]).toMatchObject({
      index: 0,
      id: 'call_mock_1_0',
      function: { name: 'calculator' },
    });
    expect(calls[0]?.function.arguments).not.toBe('');
    for (const call of calls.slice(1))
      expect(Object.keys(call).sort()).toEqual(['function', 'index']);
    expect(JSON.parse(argumentsOf(chunks))).toEqual({ expression: '(1+2)*3' });
  });

  it('vendor-quirks：带 include_usage 时其余分片 usage 为 null，最后有用量分片', async () => {
    const { chunks } = await stream([user('[[scenario:vendor-quirks]]')], {
      stream_options: { include_usage: true },
    });
    expect(chunks.slice(0, -1).every((chunk) => chunk.usage === null)).toBe(true);
    expect(chunks.at(-1)?.choices).toEqual([]);
    expect(typeof chunks.at(-1)?.usage?.total_tokens).toBe('number');
  });

  it('call-tool：按参数发出调用，字符串参数原样发出，第 2 步回复「完成」', async () => {
    const call = { name: 'calculator', arguments: { expression: '1 + 2' } };
    const single = user(`[[scenario:call-tool]] ${JSON.stringify(call)}`);
    const first = await stream([single]);
    expect(toolCallsOf(first.chunks)[0]?.function.name).toBe('calculator');
    expect(argumentsOf(first.chunks)).toBe('{"expression":"1 + 2"}');
    const second = await stream([single, assistant, tool({ value: 3 })]);
    expect(contentOf(second.chunks)).toBe(DONE_REPLY);

    const many = JSON.stringify([call, { name: 'save_note', arguments: '{"title":' }]);
    const calls = toolCallsOf((await stream([user(`[[scenario:call-tool]] ${many}`)])).chunks);
    expect(calls.filter((c) => c.id).map((c) => c.function.name)).toEqual([
      'calculator',
      'save_note',
    ]);
    const rawArguments = calls.filter((c) => c.index === 1).map((c) => c.function.arguments);
    expect(rawArguments.join('')).toBe('{"title":');
  });

  it('long-text：按参数给出分片数和每片的字符数', async () => {
    const { chunks, done } = await stream([user('[[scenario:long-text]]{"chunks":3,"size":5}')]);
    expect(done).toBe(true);
    expect(deltaContents(chunks.slice(1, -1))).toEqual(['xxxxx', 'xxxxx', 'xxxxx']);
  });

  it('text-then-tools：先输出几段文字，再发出工具调用，第 2 步回复「完成」', async () => {
    const parameters = {
      text: [
        { chunks: 1, size: 3 },
        { chunks: 2, size: 1 },
      ],
      calls: [{ name: 'save_note', arguments: '{}' }],
    };
    const request = user(`[[scenario:text-then-tools]] ${JSON.stringify(parameters)}`);
    const { chunks, done } = await stream([request]);
    expect(done).toBe(true);
    expect(deltaContents(chunks).filter((content) => content)).toEqual(['xxx', 'x', 'x']);
    expect(toolCallsOf(chunks)[0]?.function.name).toBe('save_note');
    expect(chunks.at(-1)?.choices[0]?.finish_reason).toBe('tool_calls');
    const second = await stream([request, assistant, tool({ note_id: 'note_1' })]);
    expect(contentOf(second.chunks)).toBe(DONE_REPLY);
  });

  it('raw-stream：分片、行结束符、Content-Type 都按参数原样发送，不补 [DONE]', async () => {
    const parameters = {
      frames: [{ error: { message: '过载' } }, 'not json'],
      contentType: 'text/html',
      eol: '\r\n',
      sliceBytes: 1,
    };
    const request = user(`[[scenario:raw-stream]] ${JSON.stringify(parameters)}`);
    const response = await post({ stream: true, messages: [request] });
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(await response.text()).toBe(
      'data: {"error":{"message":"过载"}}\r\n\r\ndata: not json\r\n\r\n',
    );
    const second = await stream([request, assistant, tool({ value: 3 })]);
    expect(contentOf(second.chunks)).toBe(DONE_REPLY);
  });

  it.each([
    ['call-tool 没有参数', '[[scenario:call-tool]]'],
    ['call-tool 缺少 arguments', '[[scenario:call-tool]] {"name":"calculator"}'],
    ['call-tool 空数组', '[[scenario:call-tool]] []'],
    ['long-text 分片数为 0', '[[scenario:long-text]] {"chunks":0,"size":1}'],
    ['long-text 过长', '[[scenario:long-text]] {"chunks":9000000,"size":1}'],
    ['text-then-tools 没有调用', '[[scenario:text-then-tools]] {"text":[{"chunks":1,"size":1}]}'],
    [
      'text-then-tools 没有文字',
      '[[scenario:text-then-tools]] {"text":[],"calls":[{"arguments":{}}]}',
    ],
    ['raw-stream 没有分片', '[[scenario:raw-stream]] {}'],
    ['raw-stream 的行结束符不对', '[[scenario:raw-stream]] {"frames":[],"eol":"x"}'],
  ])('参数不合法时返回 400：%s', async (_name, text) => {
    const response = await post({ stream: true, messages: [user(text)] });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ErrorBody).error.code).toBe('invalid_request');
  });

  it('非流式请求返回完整的 chat.completion', async () => {
    const response = await post({ messages: [user('[[scenario:parallel-tools]]')], tools });
    const body = (await response.json()) as Completion;
    expect(body.object).toBe('chat.completion');
    expect(body.choices[0]?.finish_reason).toBe('tool_calls');
    expect(body.choices[0]?.message.tool_calls.map((call) => call.function.name)).toEqual([
      'calculator',
      'save_note',
    ]);
  });

  it('weather-and-bill：一次给出两个调用，按 id 读取乱序回传的天气和金额', async () => {
    const request = user('[[scenario:weather-and-bill]]');
    const calls = toolCallsOf((await stream([request])).chunks);
    expect(calls.filter((c) => c.id).map((c) => [c.id, c.function.name])).toEqual([
      ['call_mock_1_0', 'get_weather'],
      ['call_mock_1_1', 'calculate_bill'],
    ]);
    const args = (i: number) =>
      calls
        .filter((c) => c.index === i)
        .map((c) => c.function.arguments)
        .join('');
    expect(args(0)).toBe('{"city":"上海"}');
    expect(args(1)).toBe('{"unit_price":"0.10","quantity":3}');
    const weather = tool({ city: '上海', condition: '小雨', temperature_c: 16 });
    const bill = tool({ total: '0.45', currency: 'CNY' }, 'call_mock_1_1');
    const second = await stream([request, assistant, bill, weather]);
    expect(contentOf(second.chunks)).toBe('上海小雨，16°C。合计 0.45 CNY。');
    expect(finishReasonOf(second.chunks)).toBe('stop');
    expect(contentOf((await stream([request, assistant, weather])).chunks)).toBe(
      '没能取得账单金额。',
    );
  });

  it('weather-budget：由天气决定是否进入下一轮，只接收对应调用的金额', async () => {
    const request = user('[[scenario:weather-budget]]');
    expect(argumentsOf((await stream([request])).chunks)).toBe('{"city":"上海"}');
    const history = (condition: string) => [
      request,
      assistant,
      tool({ city: '上海', temperature_c: 22, condition }),
    ];
    expect(contentOf((await stream(history('晴'))).chunks)).toBe('上海晴，不需要算账。');
    const second = await stream(history('多云'));
    expect(toolCallsOf(second.chunks)[0]).toMatchObject({
      id: 'call_mock_2_0',
      function: { name: 'calculate_bill' },
    });
    const last = [...history('多云'), assistant];
    const amount = { total: '0.30', currency: 'CNY' };
    const done = await stream([...last, tool(amount, 'call_mock_2_0')]);
    expect(contentOf(done.chunks)).toBe('上海多云，三件商品合计 0.30 元。');
    expect(contentOf((await stream([...last, tool(amount)])).chunks)).toBe('没能取得账单金额。');
    const failed = await stream([request, assistant, tool({ error: { code: 'unavailable' } })]);
    expect(contentOf(failed.chunks)).toBe('没能取得上海天气。');
  });

  it('每个场景都有说明', () => {
    expect(scenarioNames).toContain('vendor-quirks');
    expect(scenarioNames).toContain('parallel-tools');
  });
});

describe('测试辅助接口', () => {
  it('GET /_mock/active 按用户消息里的标记统计还没结束的请求，客户端断开后归零', async () => {
    const active = async () =>
      (
        (await (await fetch(`${server.url}/_mock/active?contains=marker-42`)).json()) as {
          active: number;
        }
      ).active;
    const response = await post({ stream: true, messages: [user('[[scenario:slow]] marker-42')] });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    expect(await active()).toBe(1);
    await reader.cancel();
    const deadline = Date.now() + 2000;
    while ((await active()) !== 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await active()).toBe(0);
  });
});

describe('测试辅助接口：请求记录', () => {
  it('GET /_mock/requests 按用户消息里的标记返回收到的请求体', async () => {
    await stream([user('[[scenario:default]] record-7')], {
      stream_options: { include_usage: true },
    });
    const response = await fetch(`${server.url}/_mock/requests?contains=record-7`);
    const { requests, authorizations } = (await response.json()) as {
      requests: { stream_options?: unknown }[];
      authorizations: (string | null)[];
    };
    expect(requests).toHaveLength(1);
    expect(requests[0]?.stream_options).toEqual({ include_usage: true });
    expect(authorizations).toEqual(['Bearer anything']);
  });

  it('请求体发完后调用方立即断开的请求，不会一直算作进行中', async () => {
    const { connect } = await import('node:net');
    const tags = Array.from({ length: 10 }, (_, index) => `half-close-${index}`);
    for (const [index, tag] of tags.entries()) {
      const body = JSON.stringify({ stream: true, messages: [user(`[[scenario:slow]] ${tag}`)] });
      const socket = connect(server.port, '127.0.0.1');
      socket.on('error', () => undefined);
      await new Promise((resolve) => socket.once('connect', resolve));
      const head =
        'POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`;
      // 整个请求写出去之后立即断开（一半用 end 半关闭，一半直接销毁）
      socket.write(head + body, () => (index % 2 === 0 ? socket.end() : socket.destroy()));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    const recorded = (await (
      await fetch(`${server.url}/_mock/requests?contains=half-close-`)
    ).json()) as { requests: unknown[] };
    expect(recorded.requests.length, '请求应当确实到达了模拟模型').toBeGreaterThan(0);
    const active = (await (
      await fetch(`${server.url}/_mock/active?contains=half-close-`)
    ).json()) as { active: number };
    expect(active.active).toBe(0);
  });

  it('返回 400 的请求也会记录下来', async () => {
    await post({ messages: [user('[[scenario:nope]] bad-request-9')] });
    const { requests } = (await (
      await fetch(`${server.url}/_mock/requests?contains=bad-request-9`)
    ).json()) as { requests: unknown[] };
    expect(requests).toHaveLength(1);
  });
});

describe('关闭', () => {
  it('有挂起的 hang 连接时 close 也能完成', async () => {
    const other = await startMockLlm();
    const pending = fetch(`${other.baseUrl}/chat/completions`, {
      method: 'POST',
      body: JSON.stringify({ stream: true, messages: [user('[[scenario:hang]]')] }),
    })
      .then((response) => response.text())
      .catch(() => 'closed');
    // 等到连接确实挂在服务端，再关闭，确保测的是「有挂起连接时关闭」
    const activeHang = async () =>
      (
        (await (await fetch(`${other.url}/_mock/active?contains=hang`)).json()) as {
          active: number;
        }
      ).active;
    const deadline = Date.now() + 2000;
    while ((await activeHang()) === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await activeHang()).toBe(1);
    await other.close();
    expect(await pending).toBe('closed');
  });
});
