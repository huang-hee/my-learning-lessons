import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type * as EventsModule from '../solution/src/model-events.ts';
import { readEvents, type SseEvent } from '../solution/src/sse.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { toModelEvents } = (await import(
  join(target, 'src', 'model-events.ts')
)) as typeof EventsModule;

type ModelEvent = EventsModule.ModelEvent;
type Chunk = Record<string, unknown> & { choices: Record<string, unknown>[] };

/**
 * 读出模拟模型录下来的一段流（tests/fixtures/*.sse，由 dev/record-fixtures.ts 录制），
 * 返回每个事件的 data：分片是解析好的对象，结束标记是字符串 [DONE]。
 */
async function fixture(name: string): Promise<(Chunk | '[DONE]')[]> {
  const bytes = await readFile(new URL(`./fixtures/${name}.sse`, import.meta.url));
  const body = new Blob([bytes]).stream();
  const items: (Chunk | '[DONE]')[] = [];
  for await (const { data } of readEvents(body)) {
    items.push(data === '[DONE]' ? data : (JSON.parse(data) as Chunk));
  }
  return items;
}

/** 把分片原样（或改过之后）交给 toModelEvents，收集产生的事件；出错时一并返回错误 */
async function run(items: readonly (Chunk | '[DONE]')[]) {
  async function* source(): AsyncGenerator<SseEvent> {
    for (const item of items) {
      // 和网络读取一样，每一片之间让出一次
      await Promise.resolve();
      yield { event: 'message', data: item === '[DONE]' ? item : JSON.stringify(item) };
    }
  }
  const events: ModelEvent[] = [];
  let error: unknown;
  try {
    for await (const event of toModelEvents(source())) events.push(event);
  } catch (caught) {
    error = caught;
  }
  return { events, error };
}

/** 失败说明里把错误换成一句话，期望值是「没有出错」 */
function describeError(error: unknown): string {
  if (error === undefined) return '没有出错';
  return error instanceof Error
    ? `抛出了 ${error.name}：${error.message}`
    : `抛出了 ${JSON.stringify(error)}`;
}

async function runOk(items: readonly (Chunk | '[DONE]')[]): Promise<ModelEvent[]> {
  const { events, error } = await run(items);
  expect(describeError(error), '收到 [DONE] 正常结束的流，不应抛出错误').toBe('没有出错');
  return events;
}

const ofType = <T extends ModelEvent['type']>(events: ModelEvent[], type: T) =>
  events.filter((event): event is Extract<ModelEvent, { type: T }> => event.type === type);

/** 一个事件写成一小段文字：失败说明里直接比较这些文字，不用读对象的差异 */
function brief(event: ModelEvent): string {
  switch (event.type) {
    case 'text.delta':
      return `text.delta ${JSON.stringify(event.text)}`;
    case 'tool_call.started':
      return `started #${event.index} ${event.id} ${event.name}`;
    case 'tool_call.arguments':
      return `arguments #${event.index} ${JSON.stringify(event.delta)}`;
    case 'tool_call.completed': {
      const parsed = event.arguments === undefined ? 'undefined' : JSON.stringify(event.arguments);
      return `completed #${event.index} ${event.id} ${event.name} 原文 ${JSON.stringify(event.rawArguments)} 解析为 ${parsed}`;
    }
    case 'finished':
      return `finished ${event.reason}`;
    case 'usage':
      return `usage 输入 ${event.inputTokens} 输出 ${event.outputTokens}`;
    default:
      return JSON.stringify(event);
  }
}

const briefAll = (events: readonly ModelEvent[]) =>
  events.length === 0 ? '（没有事件）' : events.map(brief).join('，');

const texts = (...items: string[]) => briefAll(items.map((text) => ({ type: 'text.delta', text })));

test('文字片段按顺序变成 text.delta', async () => {
  const events = await runOk(await fixture('text'));
  expect(
    briefAll(ofType(events, 'text.delta')),
    '模拟模型的默认回复分 5 片送达，每片 delta.content 变成一个 text.delta，顺序不变',
  ).toBe(texts('你好', '，我', '是模', '拟模', '型。'));
});

test('空的 delta 不产生事件', async () => {
  const events = await runOk(await fixture('text'));
  expect(
    briefAll(events),
    '第一片只有 role 和空字符串 content，最后一片 delta 是 {}：都不应产生 text.delta。' +
      '整段流只应得到 5 个 text.delta 和 1 个 finished',
  ).toBe(`${texts('你好', '，我', '是模', '拟模', '型。')}，finished stop`);

  const tools = await runOk(await fixture('multi-tool'));
  expect(
    briefAll(ofType(tools, 'text.delta')),
    '工具调用的流里第一片 content 是 null，不应产生 text.delta',
  ).toBe('（没有事件）');
});

test('工具参数跨片拼接，在 finished 之前给出解析好的参数', async () => {
  const events = await runOk(await fixture('multi-tool'));
  expect(
    briefAll(events.filter((event) => event.type.startsWith('tool_call.'))),
    '一个 calculator 调用：第一片给出 id 和 name，参数分 3 片到达，拼好后解析成对象',
  ).toBe(
    [
      'started #0 call_mock_1_0 calculator',
      'arguments #0 "{\\"expres"',
      'arguments #0 "sion\\":\\"1"',
      'arguments #0 "+2\\"}"',
      'completed #0 call_mock_1_0 calculator 原文 "{\\"expression\\":\\"1+2\\"}" 解析为 {"expression":"1+2"}',
    ].join('，'),
  );
  const order = events.map((event) => event.type);
  const completed = order.indexOf('tool_call.completed');
  const finished = order.indexOf('finished');
  expect(
    completed !== -1 && completed < finished
      ? '先 completed 后 finished'
      : `实际顺序：${order.join(' → ')}`,
    '结束原因那一片要先结束工具调用（tool_call.completed），再给出 finished',
  ).toBe('先 completed 后 finished');
});

test('id 和 name 只在第一片，后续分片也归到同一个调用', async () => {
  // vendor-quirks：第一片就带一段参数，之后的分片只有 index 和参数；每片还多了 obfuscation 等字段
  const quirks = await runOk(await fixture('vendor-quirks'));
  expect(briefAll(ofType(quirks, 'tool_call.started')), '同一个 index 只应产生一次 started').toBe(
    'started #0 call_mock_1_0 calculator',
  );
  expect(
    briefAll(ofType(quirks, 'tool_call.completed')),
    '第一片带的那段参数也要拼进去；后续分片没有 id 和 name，结束时仍是第一片给的值',
  ).toBe(
    'completed #0 call_mock_1_0 calculator 原文 "{\\"expression\\":\\"(1+2)*3\\"}" 解析为 {"expression":"(1+2)*3"}',
  );

  // 官方文档示例里，后续分片的 id、name、type 都是 null，不能用 null 覆盖第一片的值
  const items = (await fixture('multi-tool')).map((item, position) => {
    if (item === '[DONE]' || position < 2) return item;
    const choice = item.choices[0] as { delta: { tool_calls?: Record<string, unknown>[] } };
    for (const call of choice.delta.tool_calls ?? []) {
      call['id'] = null;
      call['type'] = null;
      call['function'] = { name: null, ...(call['function'] as object) };
    }
    return item;
  });
  const nulls = await runOk(items);
  expect(
    ofType(nulls, 'tool_call.completed')
      .map(({ id, name }) => `completed ${id} ${name}`)
      .join('，'),
    '后续分片的 id、name 为 null 时，应保留第一片的值',
  ).toBe('completed call_mock_1_0 calculator');
});

test('多个工具调用按 index 交错到达', async () => {
  // parallel-tools 的真实输出里两个调用先后到达；把它们的分片交错排列，按 index 拼接就不受顺序影响
  const items = await fixture('parallel-tools');
  const head = items.slice(0, 1);
  const parts = (index: number) =>
    items.filter(
      (item) =>
        item !== '[DONE]' &&
        (item.choices[0]?.['delta'] as { tool_calls?: { index: number }[] } | undefined)
          ?.tool_calls?.[0]?.index === index,
    );
  const [a, b] = [parts(0), parts(1)];
  const mixed = Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
    [a[i], b[i]].filter((item) => item !== undefined),
  ).flat();
  const tail = items.slice(1 + a.length + b.length);
  const events = await runOk([...head, ...mixed, ...tail]);

  expect(briefAll(ofType(events, 'tool_call.started')), '两个调用各产生一次 started').toBe(
    'started #0 call_mock_1_0 calculator，started #1 call_mock_1_1 save_note',
  );
  expect(
    ofType(events, 'tool_call.completed')
      .map((event) => `#${event.index} ${event.name} ${JSON.stringify(event.arguments)}`)
      .join('，'),
    '分片交错到达时要按 index 分别拼接，两个调用的参数不能串',
  ).toBe(
    '#0 calculator {"expression":"1+2"}，#1 save_note {"title":"购物清单","content":"牛奶、鸡蛋、面包"}',
  );
});

test('参数不是合法 JSON 时 arguments 为 undefined，rawArguments 保留原文', async () => {
  const { events, error } = await run(await fixture('bad-arguments'));
  expect(describeError(error), '参数解析失败不应让整个流出错：JSON.parse 抛出的错误要接住').toBe(
    '没有出错',
  );
  expect(
    briefAll(ofType(events, 'tool_call.completed')),
    'bad-arguments 的参数不完整：照样给出 tool_call.completed，rawArguments 是拼好的原文，arguments 为 undefined',
  ).toBe('completed #0 call_mock_1_0 calculator 原文 "{\\"expression\\": \\"1+" 解析为 undefined');
  expect(briefAll(ofType(events, 'finished')), '之后的结束原因照常给出').toBe(
    'finished tool_calls',
  );
});

test('结束原因映射到统一的取值', async () => {
  const items = await fixture('text');
  const cases = [
    ['stop', 'stop'],
    ['length', 'length'],
    ['tool_calls', 'tool_calls'],
    ['content_filter', 'content_filter'],
    ['function_call', 'other'],
    ['some_new_reason', 'other'],
  ] as const;
  for (const [raw, expected] of cases) {
    const changed = items.map((item) =>
      item !== '[DONE]' && typeof item.choices[0]?.['finish_reason'] === 'string'
        ? { ...item, choices: [{ ...item.choices[0], finish_reason: raw }] }
        : item,
    );
    expect(
      briefAll(ofType(await runOk(changed), 'finished')),
      `finish_reason 为 ${raw} 时应得到一个 finished，reason 为 ${expected}（四种常见值照搬，其余都是 other）`,
    ).toBe(`finished ${expected}`);
  }
});

test('只有用量的分片（choices 为空）变成 usage 事件', async () => {
  const withUsage = await runOk(await fixture('text-usage'));
  expect(
    briefAll(ofType(withUsage, 'usage')),
    '请求带 stream_options.include_usage 时，[DONE] 前的那一片 choices 为空、带 usage',
  ).toBe('usage 输入 2 输出 10');
  expect(
    briefAll(withUsage.slice(-2)),
    '最后两个事件应是 finished 和 usage：用量那一片在结束原因之后',
  ).toBe('finished stop，usage 输入 2 输出 10');

  const quirks = await runOk(await fixture('vendor-quirks'));
  expect(
    briefAll(ofType(quirks, 'usage')),
    'vendor-quirks 没有要求也发了用量分片，同样变成 usage',
  ).toBe('usage 输入 30 输出 34');
});

test('没有 [DONE] 就断流要抛错', async () => {
  const { events, error } = await run(await fixture('stream-cut'));
  // 只看非空的文字：空文字是另一条要求的事，不在这里重复扣分
  const said = ofType(events, 'text.delta').filter((event) => event.text !== '');
  expect(briefAll(said), '断流之前收到的 3 段文字应照常交出').toBe(
    texts('流式输出', '把一次完', '整的回复'),
  );
  expect(
    error === undefined ? '没有抛错，当作正常结束了' : '抛出了错误',
    'stream-cut 发了几段文字就断开了，始终没有 [DONE]：事件流结束时应抛出错误，不能当作正常结束',
  ).toBe('抛出了错误');
});
