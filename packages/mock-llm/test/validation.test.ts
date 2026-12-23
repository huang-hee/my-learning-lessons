import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_REPLY,
  DONE_REPLY,
  LONG_TEXT,
  NO_TOOLS_REPLY,
  REFUSAL_REPLY,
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

type Json = Record<string, unknown>;

interface Reply {
  status: number;
  error?: { message: string; type: string; param: string | null; code: string | null };
  finishReason?: string;
  message?: {
    content: string | null;
    refusal: string | null;
    tool_calls?: { id: string; function: { name?: string; arguments: string } }[];
  };
  usage?: { completion_tokens: number };
}

const define = (name: unknown) => ({ type: 'function', function: { name, parameters: {} } });
const tools = [define('calculator'), define('save_note')];
const user = (content: string) => ({ role: 'user', content });
const call = (id: string, name = 'calculator') => ({
  id,
  type: 'function',
  function: { name, arguments: '{}' },
});
const calling = (...calls: unknown[]) => ({ role: 'assistant', content: null, tool_calls: calls });
const result = (id?: string) => ({ role: 'tool', content: '{"value":3}', tool_call_id: id });

async function send(body: Json, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${server.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ model: 'mock', ...body }),
  });
}

async function complete(body: Json): Promise<Reply> {
  const response = await send(body);
  const data = (await response.json()) as {
    error?: Reply['error'];
    choices?: { message: Reply['message']; finish_reason: string }[];
    usage?: Reply['usage'];
  };
  const choice = data.choices?.[0];
  return {
    status: response.status,
    error: data.error,
    message: choice?.message,
    finishReason: choice?.finish_reason,
    usage: data.usage,
  };
}

interface Delta {
  content?: string | null;
  refusal?: string;
  tool_calls?: unknown[];
}

/** 流式请求的各个 delta 和结束原因。 */
async function streamed(body: Json): Promise<{ deltas: Delta[]; finishReason: string | null }> {
  const response = await send({ ...body, stream: true });
  expect(response.status).toBe(200);
  const choices = (await response.text())
    .split('\n\n')
    .filter((block) => block.startsWith('data: {'))
    .map((block) => JSON.parse(block.slice(6)) as { choices: unknown[] })
    .flatMap(({ choices }) => choices as { delta: Delta; finish_reason: string | null }[]);
  return {
    deltas: choices.map(({ delta }) => delta),
    finishReason: choices.at(-1)?.finish_reason ?? null,
  };
}

/** 请求被拒绝，返回错误对象；形状和真实接口一致。 */
async function rejected(body: Json) {
  const { status, error } = await complete(body);
  expect(status).toBe(400);
  expect(Object.keys(error!).sort()).toEqual(['code', 'message', 'param', 'type']);
  expect(error!.type).toBe('invalid_request_error');
  return error!;
}

describe('工具调用和工具结果的配对', () => {
  const question = user('[[scenario:tool-auto]]');

  it.each([
    [
      '删掉工具结果',
      [question, calling(call('a')), user('继续')],
      'messages.[1].role',
      /第 2 条消息（assistant）.*缺少结果：a.*第 3 条消息（user）/,
    ],
    [
      '历史停在工具调用上',
      [question, calling(call('a'))],
      'messages.[1].role',
      /缺少结果：a.*没有后续消息/,
    ],
    [
      '两个调用只回了一个',
      [question, calling(call('a'), call('b')), result('b')],
      'messages.[1].role',
      /缺少结果：a。/,
    ],
    [
      '中间夹了别的消息',
      [question, calling(call('a'), call('b')), result('a'), user('等等'), result('b')],
      'messages.[1].role',
      /缺少结果：b.*第 4 条消息（user）/,
    ],
    [
      '编号对不上',
      [question, calling(call('a')), result('x')],
      'messages.[2].role',
      /第 3 条消息（tool）回答的是 x，第 2 条消息/,
    ],
    [
      '同一个调用回了两次',
      [question, calling(call('a')), result('a'), result('a')],
      'messages.[3].role',
      /重复回答了工具调用 a/,
    ],
    [
      '结果在调用前面',
      [question, result('a'), calling(call('a'))],
      'messages.[1].role',
      /前面没有发起工具调用的 assistant 消息/,
    ],
    [
      '结果没带编号',
      [question, calling(call('a')), result()],
      'messages.[2].tool_call_id',
      /没有 tool_call_id/,
    ],
  ])('%s：400，指出哪条消息、哪个编号', async (_name, messages, param, message) => {
    const error = await rejected({ messages, tools });
    expect(error.param).toBe(param);
    expect(error.code).toBeNull();
    expect(error.message).toMatch(message);
  });

  it('流式请求同样在开始输出前返回 400', async () => {
    const response = await send({ messages: [question, calling(call('a'))], tools, stream: true });
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('application/json');
  });

  it('声明期望被拒绝：不合规的照常返回 400，合规的返回 500，不会当作演示成功', async () => {
    const declared = async (messages: unknown[]) => {
      const response = await send({ messages, tools }, { 'X-Mock-Expect': 'rejected' });
      return [response.status, ((await response.json()) as Reply).error?.code];
    };
    expect(await declared([question, calling(call('a'))])).toEqual([400, null]);
    expect(await declared([question])).toEqual([500, 'expected_rejection']);
  });

  it('一批结果先后不限；不同轮次可以用相同的编号', async () => {
    const round = [calling(call('a'), call('b')), result('b'), result('a')];
    const { status } = await complete({
      messages: [question, ...round, { role: 'assistant', content: '好' }, question, ...round],
      tools,
    });
    expect(status).toBe(200);
  });

  it.each([
    ['assistant 既没有内容也没有调用', { role: 'assistant', content: null }],
    ['调用没有编号', calling({ type: 'function', function: { name: 'x', arguments: '' } })],
    ['参数不是字符串', calling({ ...call('a'), function: { name: 'calculator', arguments: {} } })],
    ['编号重复', calling(call('a'), call('a'))],
  ])('assistant 消息不完整：%s', async (_name, message) => {
    await rejected({ messages: [question, message, result('a')], tools });
  });

  it('tool_calls 是空数组：code 为 empty_array，和真实接口一致', async () => {
    const { status, error } = await complete({ messages: [question, calling()], tools });
    expect([status, error?.type, error?.param, error?.code]).toEqual([
      400,
      'invalid_request_error',
      'messages[1].tool_calls',
      'empty_array',
    ]);
  });
});

describe('工具名', () => {
  const history = (name: string, input = '[[scenario:tool-auto]]') => [
    user(input),
    calling(call('call_mock_1_0', name)),
    result('call_mock_1_0'),
  ];

  it.each([
    ['带点', 'math.add'],
    ['带空格', 'add numbers'],
    ['中文', '计算器'],
    ['空', ''],
    ['超过 64 个字符', 'a'.repeat(65)],
    ['不是字符串', null],
  ])('定义和历史里的名字不合规都拒绝：%s', async (_name, name) => {
    const defined = await rejected({
      messages: [user('你好')],
      tools: [define('ok'), define(name)],
    });
    expect(defined.param).toBe('tools[1].function.name');
    const used = await rejected({ messages: history(name as string), tools });
    expect(used.param).toBe('messages[1].tool_calls[0].function.name');
  });

  it('64 个字符、含下划线和连字符的名字可以用', async () => {
    const name = `Get_weather-2${'x'.repeat(51)}`;
    expect((await complete({ messages: history(name), tools: [define(name)] })).status).toBe(200);
  });

  it('历史里用了 tools 没定义的工具：400，说明是哪个调用、哪个工具', async () => {
    const error = await rejected({ messages: history('get_weather'), tools });
    expect(error.param).toBe('messages[1].tool_calls[0].function.name');
    expect(error.message).toMatch(/第 2 条消息.*call_mock_1_0.*get_weather.*没有定义/);
  });

  it('模型自己编出来的工具名可以原样带回，接着说话时也不影响；别的名字仍然拒绝', async () => {
    const made = history('get_weather', '[[scenario:unknown-tool]]');
    expect((await complete({ messages: made, tools })).message?.content).toBe(
      '没有可用的天气工具。',
    );
    const later = [...made, { role: 'assistant', content: '没有天气工具。' }, user('你好')];
    expect((await complete({ messages: later, tools })).message?.content).toBe(DEFAULT_REPLY);
    await rejected({ messages: history('get_news', '[[scenario:unknown-tool]]'), tools });
  });

  it('只有 missing-tool-name 场景收下空的工具名', async () => {
    const messages = history('', '[[scenario:missing-tool-name]]');
    expect((await complete({ messages, tools })).status).toBe(200);
  });

  it.each([[[{ name: 'calculator' }]], ['calculator']])('tools 的写法不对：%j', async (value) => {
    expect((await rejected({ messages: [user('你好')], tools: value })).param).toMatch(/^tools/);
  });
});

describe('没有可用的工具', () => {
  it.each([
    ['没传 tools', {}],
    ['tools 是空数组', { tools: [] }],
    ['tool_choice 是 none', { tools, tool_choice: 'none' }],
  ])('%s：不返回工具调用', async (_name, extra) => {
    const body = { messages: [user('[[scenario:parallel-tools]]')], ...extra };
    const { message, finishReason } = await complete(body);
    expect(message).toEqual({ role: 'assistant', content: NO_TOOLS_REPLY, refusal: null });
    expect(finishReason).toBe('stop');
    const stream = await streamed(body);
    expect(stream.deltas.some((delta) => delta.tool_calls)).toBe(false);
    expect(stream.finishReason).toBe('stop');
  });

  it('声明了 ignoresMissingTools：没给工具也返回调用，带回结果后走到第 2 步', async () => {
    const input = user(
      '[[scenario:call-tool]] {"name":"calculator","arguments":{},"ignoresMissingTools":true}',
    );
    const first = await complete({ messages: [input], tools: [] });
    expect(first.finishReason).toBe('tool_calls');
    const messages = [input, first.message, result('call_mock_1_0')];
    expect((await complete({ messages, tools: [] })).message?.content).toBe(DONE_REPLY);
  });

  it('最后一步不再传 tools，历史里已有的调用照常接受', async () => {
    const messages = [
      user('[[scenario:tool-auto]]'),
      calling(call('call_mock_1_0')),
      result('call_mock_1_0'),
    ];
    expect((await complete({ messages })).message?.content).toBe('1+2 的计算结果是 3。');
  });
});

describe('输出长度上限', () => {
  it.each(['max_tokens', 'max_completion_tokens'])(
    '%s 截断文字，结束原因为 length',
    async (key) => {
      const body = { messages: [user('[[scenario:text]]')], [key]: 10 };
      const { message, finishReason, usage } = await complete(body);
      expect(message?.content).toBe(LONG_TEXT.slice(0, 10));
      expect(finishReason).toBe('length');
      expect(usage?.completion_tokens).toBe(10);
      const stream = await streamed(body);
      expect(stream.deltas.map((delta) => delta.content ?? '').join('')).toBe(
        LONG_TEXT.slice(0, 10),
      );
      expect(stream.finishReason).toBe('length');
    },
  );

  it('正好够用、为 null 时不截断', async () => {
    for (const limit of [DEFAULT_REPLY.length, null]) {
      const { message, finishReason } = await complete({
        messages: [user('你好')],
        max_completion_tokens: limit,
      });
      expect([message?.content, finishReason]).toEqual([DEFAULT_REPLY, 'stop']);
    }
  });

  it('截断工具调用：参数只剩半截，放不下名字的调用不出现', async () => {
    const messages = [user('[[scenario:parallel-tools]]')];
    const at = (limit: number) => complete({ messages, tools, max_completion_tokens: limit });
    const half = await at('calculator'.length + 5);
    expect(half.message?.tool_calls?.map((item) => item.function)).toEqual([
      { name: 'calculator', arguments: '{"exp' },
    ]);
    expect(half.finishReason).toBe('length');
    expect(half.usage?.completion_tokens).toBe(15);
    const none = await at(3);
    expect(none.message).toEqual({ role: 'assistant', content: null, refusal: null });
    expect(none.finishReason).toBe('length');
  });

  it('先输出文字再调用工具时，文字也占额度', async () => {
    const plan = {
      text: [{ chunks: 2, size: 3 }],
      calls: [{ name: 'save_note', arguments: '{}' }],
    };
    const { message, usage } = await complete({
      messages: [user(`[[scenario:text-then-tools]] ${JSON.stringify(plan)}`)],
      tools,
      max_completion_tokens: 4,
    });
    expect(message).toEqual({ role: 'assistant', content: 'xxxx', refusal: null });
    expect(usage?.completion_tokens).toBe(4);
  });

  it('stream-cut：上限先到就正常结束，断开先到就照旧断开', async () => {
    const messages = [user('[[scenario:stream-cut]]')];
    expect((await streamed({ messages, max_tokens: 5 })).finishReason).toBe('length');
    const response = await send({ messages, max_tokens: 50, stream: true });
    await expect(response.text()).rejects.toThrow();
  });

  it.each([
    [{ max_tokens: 0 }, 'max_tokens'],
    [{ max_completion_tokens: 1.5 }, 'max_completion_tokens'],
    [{ max_completion_tokens: '8' }, 'max_completion_tokens'],
    [{ max_tokens: 8, max_completion_tokens: 8 }, 'max_tokens'],
  ])('写法不对：%j', async (extra, param) => {
    expect((await rejected({ messages: [user('你好')], ...extra })).param).toBe(param);
  });
});

describe('refusal', () => {
  const messages = [user('[[scenario:refusal]]')];

  it('说明放在 refusal 里，content 为 null，结束原因为 stop', async () => {
    const { message, finishReason } = await complete({ messages });
    expect(message).toEqual({ role: 'assistant', content: null, refusal: REFUSAL_REPLY });
    expect(finishReason).toBe('stop');
  });

  it('流式时逐片放在 delta.refusal 里，不出现在 content 里', async () => {
    const { deltas, finishReason } = await streamed({ messages });
    expect(deltas.map((delta) => delta.refusal ?? '').join('')).toBe(REFUSAL_REPLY);
    expect(deltas.every((delta) => !delta.content)).toBe(true);
    expect(finishReason).toBe('stop');
  });

  it('带着上一次的拒绝继续说话', async () => {
    const history = [...messages, { role: 'assistant', refusal: REFUSAL_REPLY }, user('你好')];
    expect((await complete({ messages: history })).message?.content).toBe(DEFAULT_REPLY);
  });
});

describe('structured-output', () => {
  const schema = {
    type: 'object',
    properties: {
      category: { enum: ['access', 'billing'] },
      items: { type: 'array', items: { $ref: '#/$defs/Item' }, maxItems: 2 },
      note: { anyOf: [{ type: 'string', maxLength: 4 }, { type: 'null' }] },
    },
    required: ['category', 'items', 'note'],
    additionalProperties: false,
    $defs: {
      Item: {
        type: 'object',
        properties: { count: { type: 'integer', minimum: 1 } },
        required: ['count'],
        additionalProperties: false,
      },
    },
  };
  const good = { category: 'access', items: [{ count: 1 }], note: null };
  const format = (strict: boolean) => ({
    type: 'json_schema',
    json_schema: { name: 'ticket', strict, schema },
  });
  const ask = (parameters: Json, responseFormat: Json = format(true)) => ({
    messages: [user(`[[scenario:structured-output]] ${JSON.stringify(parameters)}`)],
    response_format: responseFormat,
  });

  it('输出符合 Schema 的 JSON', async () => {
    const { message, finishReason } = await complete(ask({ value: good }));
    expect(JSON.parse(message!.content!)).toEqual(good);
    expect(finishReason).toBe('stop');
  });

  it.each([
    ['缺字段', { category: 'access', items: [] }, '缺少字段 note'],
    ['多字段', { ...good, extra: 1 }, '多出字段 extra'],
    ['不在枚举里', { ...good, category: 'password' }, '$.category 不在 enum 里'],
    ['嵌套的类型不对', { ...good, items: [{ count: '1' }] }, '$.items[0].count 的类型不是 integer'],
    ['数值超出范围', { ...good, items: [{ count: 0 }] }, '$.items[0].count 的数值超出范围'],
    ['元素太多', { ...good, items: Array(3).fill({ count: 1 }) }, '$.items 的元素个数超出范围'],
    ['anyOf 都不符合', { ...good, note: '太长的备注' }, '$.note 不符合 anyOf'],
    ['不是 JSON', '抱歉，结果如下', '不是合法的 JSON'],
  ])(
    '不符合 Schema（%s）：声明了 flaw 才输出，没声明时 400 并指出位置',
    async (_, value, problem) => {
      const { message, finishReason } = await complete(
        ask({ value, flaw: 'schema' }, format(false)),
      );
      expect(message?.content).toBe(typeof value === 'string' ? value : JSON.stringify(value));
      expect(finishReason).toBe('stop');
      const error = await rejected(ask({ value }, format(false)));
      expect(error.message).toContain(problem);
    },
  );

  it('strict: true 时要另外声明 ignoresStrict，才输出不符合 Schema 的内容', async () => {
    const parameters = { value: {}, flaw: 'schema' };
    expect((await rejected(ask(parameters))).message).toContain('strict: true');
    const { message } = await complete(ask({ ...parameters, ignoresStrict: true }));
    expect(message?.content).toBe('{}');
  });

  it('声明了不符合，其实符合：400', async () => {
    await rejected(ask({ value: good, flaw: 'schema' }, format(false)));
  });

  it('被截断：只输出前一半，结束原因为 length；用请求里的上限也能截断', async () => {
    const full = JSON.stringify(good);
    for (const body of [
      ask({ value: good, flaw: 'truncated' }),
      { ...ask({ value: good }), max_completion_tokens: 10 },
    ]) {
      const { message, finishReason } = await complete(body);
      expect(full.startsWith(message!.content!)).toBe(true);
      expect(() => JSON.parse(message!.content!) as unknown).toThrow();
      expect(finishReason).toBe('length');
    }
  });

  it('json_object 只要求是 JSON 对象；没传 response_format 时不核对', async () => {
    const jsonMode = { type: 'json_object' };
    expect((await complete(ask({ value: { any: 1 } }, jsonMode))).status).toBe(200);
    await rejected(ask({ value: '[1]' }, jsonMode));
    const { messages } = ask({ value: '随便什么' });
    expect((await complete({ messages })).message?.content).toBe('随便什么');
  });

  it.each([{}, { value: 1, flaw: 'other' }, { value: 1, ignoresStrict: 'yes' }])(
    '参数不合法：%j',
    async (parameters) => {
      expect((await rejected(ask(parameters))).code).toBe('invalid_request');
    },
  );
});

it('call-tool 发出的调用按编号带回结果后走到第 2 步', async () => {
  const input = user('[[scenario:call-tool]] {"name":"save_note","arguments":{}}');
  const first = await complete({ messages: [input], tools });
  const messages = [input, first.message, result(first.message!.tool_calls![0]!.id)];
  expect((await complete({ messages, tools })).message?.content).toBe(DONE_REPLY);
});
