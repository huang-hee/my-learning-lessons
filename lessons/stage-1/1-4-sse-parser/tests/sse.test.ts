import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type * as SseModule from '../solution/src/sse.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { SseParser, readEvents } = (await import(join(target, 'src', 'sse.ts'))) as typeof SseModule;

type SseEvent = SseModule.SseEvent;

/** 只比较三个字段；id 为空字符串和不带 id 是一回事 */
function normalize(events: readonly SseEvent[]): SseEvent[] {
  return events.map(({ event, data, id }) => ({
    event,
    data,
    ...(id === undefined || id === '' ? {} : { id }),
  }));
}

/** 把文本一段段喂给同一个解析器，收集返回的全部事件。 */
function parse(...texts: string[]) {
  const parser = new SseParser();
  const events = normalize(texts.flatMap((text) => parser.push(text)));
  return { parser, events };
}

/** 把字节按给定的切法放进一个流，用 readEvents 读完。 */
async function readAll(chunks: readonly Uint8Array[]): Promise<SseEvent[]> {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const events: SseEvent[] = [];
  for await (const event of readEvents(body)) events.push(event);
  return normalize(events);
}

const encode = (text: string) => new TextEncoder().encode(text);

/** 失败说明里把换行、\r 等不可见字符显示出来 */
const show = (text: string) => JSON.stringify(text);

/** 把读到的值换成文字再比较：值是 null 或 undefined 时，失败说明也能按「期望 / 实际」显示 */
const asText = (value: unknown) => (typeof value === 'string' ? show(value) : String(value));

const message = (data: string, id?: string): SseEvent =>
  id === undefined ? { event: 'message', data } : { event: 'message', data, id };

test('基本事件：空行结束一条事件，没写 event 时类型为 message', () => {
  const plain = 'data: 你好\n\n';
  expect(parse(plain).events, `输入 ${show(plain)}：一行 data 加一个空行就是一条事件`).toEqual([
    message('你好'),
  ]);

  const typed = 'event: delta\ndata: 1\n\ndata: 2\n\n';
  expect(
    parse(typed).events,
    `输入 ${show(typed)}：event 字段决定第一条的类型；派发后类型缓冲要清空，第二条没写 event，应为 message`,
  ).toEqual([{ event: 'delta', data: '1' }, message('2')]);

  const typeOnly = 'event: ping\n\ndata: x\n\n';
  expect(
    parse(typeOnly).events,
    `输入 ${show(typeOnly)}：第一块只有 event、没有 data，不派发；但派发时同样要清空 event type，否则 x 的类型会变成 ping`,
  ).toEqual([message('x')]);
});

test('多行 data 用换行连接', () => {
  const lines = 'data: YHOO\ndata: +2\ndata: 10\n\n';
  expect(
    parse(lines).events,
    `输入 ${show(lines)}：同一事件里的多行 data 按顺序用 \\n 连接，末尾不多出换行`,
  ).toEqual([message('YHOO\n+2\n10')]);

  // 规范里的例子：只写 data 不带冒号，值是空字符串
  const empty = 'data\n\ndata\ndata\n\ndata:';
  expect(
    parse(empty).events,
    `输入 ${show(empty)}：第一块只有一行空的 data，事件内容是空字符串；第二块两行空 data 连起来是一个 \\n；最后一块没有空行结尾，不派发`,
  ).toEqual([message(''), message('\n')]);
});

test('注释、心跳和不认识的字段被忽略', () => {
  const text = ': ping\n\n: 心跳\ndata: a\n: 中间的注释\ndata: b\n\nfoo: bar\nDATA: x\n\n';
  expect(
    parse(text).events,
    `输入 ${show(text)}：冒号开头的行是注释；只有注释或只有不认识的字段（字段名区分大小写，DATA 不是 data）的块没有 data，不派发事件`,
  ).toEqual([message('a\nb')]);
});

test('冒号后只去掉一个空格，字段名要完全一致', () => {
  const text = 'data:test\n\ndata: test\n\ndata:  third\n\ndata: a: b\n\ndata :x\n\n';
  expect(
    parse(text).events,
    `输入 ${show(text)}：冒号后有空格时只去掉一个，其余空格保留；值从第一个冒号后开始，里面的冒号原样保留；「data 」（冒号前多了空格）不是 data 字段`,
  ).toEqual([message('test'), message('test'), message(' third'), message('a: b')]);
});

test('id 在后续事件上持续有效，含 NUL 的 id 被忽略', () => {
  const persist = parse('id: 1\ndata: first\n\ndata: second\n\n');
  expect(
    persist.events,
    '第二条事件没写 id，应沿用上一个 id「1」：last event ID 一直保留到服务端再次设置它',
  ).toEqual([message('first', '1'), message('second', '1')]);

  const reset = parse('id: 1\ndata: first\n\nid\ndata: second\n\n');
  expect(reset.events, '空的 id 字段把 last event ID 清成空字符串，第二条不再带 id').toEqual([
    message('first', '1'),
    message('second'),
  ]);
  expect(asText(reset.parser.lastEventId), 'id 被清空后 lastEventId 应为空字符串').toBe('""');

  const nul = parse('id: 5\ndata: e\n\nid: 6\0\ndata: f\n\n');
  expect(nul.events, '值里含 NUL 字符（\\0）的 id 字段整个忽略，f 仍沿用 5').toEqual([
    message('e', '5'),
    message('f', '5'),
  ]);

  const { parser, events } = parse('id: 7\n\n');
  expect(events, '只有 id、没有 data 的块不派发事件').toEqual([]);
  expect(
    asText(parser.lastEventId),
    '只有 id 的块结束时 lastEventId 也要更新：规范在「派发」的第一步就设置它，早于检查 data 是否为空',
  ).toBe('"7"');
});

test('retry 只接受纯数字', () => {
  const parser = new SseParser();
  expect(asText(parser.retry), '还没收到 retry 时应为 null').toBe('null');

  const events = normalize(parser.push('retry: 3000\ndata: x\n\n'));
  expect(events, 'retry 字段本身不产生事件，也不影响同一块里的 data').toEqual([message('x')]);
  expect(asText(parser.retry), '收到 retry: 3000 后，retry 应为数字 3000').toBe('3000');

  for (const value of ['1.5', '10x', '-1', '2e3', ' 500', '0x10']) {
    parser.push(`retry: ${value}\n\n`);
    expect(
      asText(parser.retry),
      `收到 ${show(`retry: ${value}`)} 应忽略，保持 3000：值必须全是 ASCII 数字（parseInt 和 Number 都会接受其中一些）`,
    ).toBe('3000');
  }
});

test('开头的 BOM 被去掉', async () => {
  expect(
    parse('\uFEFFdata: a\n\n').events,
    '流开头的 BOM（\\uFEFF）不属于第一个字段名，去掉后才是 data 字段',
  ).toEqual([message('a')]);

  expect(
    parse('', '\uFEFFdata: a\n\n').events,
    '先收到一段空文本、再收到 BOM 时，BOM 仍在流的开头，也要去掉',
  ).toEqual([message('a')]);

  expect(
    parse('\uFEFF\uFEFFdata: a\n\n').events,
    '只去掉一个 BOM：第二个 BOM 属于字段名「\\uFEFFdata」，这个字段不认识，不派发事件',
  ).toEqual([]);

  expect(
    parse('data: a\n\n', '\uFEFFdata: b\n\n').events,
    '只有流的开头才去 BOM：第二段开头的 BOM 是字段名的一部分，b 不应派发',
  ).toEqual([message('a')]);

  expect(
    await readAll([encode('\uFEFFdata: a\n\n')]),
    'readEvents 读到以 BOM 开头的响应体，应交出 a',
  ).toEqual([message('a')]);
  expect(
    await readAll([encode('\uFEFF\uFEFFdata: a\n\n')]),
    'readEvents 读到两个 BOM 开头的响应体，也只能去掉一个：TextDecoder 默认会去掉开头的 BOM，' +
      '解析器又去一次就去了两个。解码时传 { ignoreBOM: true }，只让解析器去',
  ).toEqual([]);
});

test('没等到空行的半个事件被丢弃', async () => {
  const parser = new SseParser();
  expect(normalize(parser.push('data: a\n\nid: 9\ndata: b\n')), '只有 a 以空行结束').toEqual([
    message('a'),
  ]);
  parser.end();
  expect(
    asText(parser.lastEventId),
    '半个事件里的 id 没等到派发，不生效，lastEventId 应仍为空字符串',
  ).toBe('""');
  expect(
    normalize([...parser.push('\n'), ...parser.push('data: c\n\n')]),
    'end() 之后半个事件已经丢弃：再来的空行不能把 b 派发出去，新的事件 c 照常派发',
  ).toEqual([message('c')]);

  parser.push('data: d');
  parser.end();
  expect(normalize(parser.push('\n\n')), 'end() 也要丢弃没收完的半行').toEqual([]);

  expect(
    await readAll([encode('data: a\n\ndata: b\n')]),
    '响应体在 b 的空行之前结束，readEvents 只应交出 a',
  ).toEqual([message('a')]);
  expect(
    await readAll([encode('data: a\n\ndata: b')]),
    '响应体停在半行，readEvents 只应交出 a',
  ).toEqual([message('a')]);
});

// region byte-cuts
test('混用三种换行时，在任意字节位置切开，结果都和一次收到相同', async () => {
  const text =
    '\uFEFF: 开始\r\nretry: 3000\r\nid: 1\r\nevent: delta\r\ndata: {"text":"你好"}\r\ndata: 第二行\r\n\r\n' +
    'data: 中\rdata: 文\r\rid: 2\ndata: 😀\n\ndata: 完\r\r';
  const expected: SseEvent[] = [
    { event: 'delta', data: '{"text":"你好"}\n第二行', id: '1' },
    message('中\n文', '1'),
    message('😀', '2'),
    message('完', '2'),
  ];
  const bytes = new TextEncoder().encode(text);
  expect(
    await readAll([bytes]),
    `不切开、一次收到全部字节时结果就不对。这段流用到了 BOM、注释、retry、id、event、多行 data 和三种换行，` +
      '先让前面几条要求都满足，再看切开的情况',
  ).toEqual(expected);

  for (let cut = 1; cut < bytes.length; cut += 1) {
    const before = new TextDecoder().decode(bytes.slice(Math.max(0, cut - 6), cut));
    const after = new TextDecoder().decode(bytes.slice(cut, cut + 6));
    expect(
      await readAll([bytes.slice(0, cut), bytes.slice(cut)]),
      `在第 ${cut} 个字节处切成两片（切点附近是 ${show(before)} | ${show(after)}）时结果不同：${cutHint(bytes, cut)}`,
    ).toEqual(expected);
  }

  const single = Array.from(bytes, (byte) => Uint8Array.of(byte));
  expect(
    await readAll(single),
    '每个字节单独一片时结果不同：被切开的字要等下一片拼完整再解码，\\r 和 \\n 分在两片时仍是一个换行，半行要留到下一片接上',
  ).toEqual(expected);
});

/** 按切点的位置给出对应的一种提示 */
function cutHint(bytes: Uint8Array, cut: number): string {
  // UTF-8 里 0x80～0xBF 是多字节字符的后续字节：切点落在一个字的中间
  if ((bytes[cut]! & 0xc0) === 0x80) {
    return '切在一个字的几个字节中间（汉字、表情、开头的 BOM 都是多字节），要用同一个解码器连续解码，等下一片拼完整';
  }
  if (bytes[cut - 1] === 0x0d && bytes[cut] === 0x0a) {
    return '切在 \\r 和 \\n 之间：它们仍是一个换行，下一段开头的 \\n 不能再算一个空行';
  }
  return '切在一行中间：没收完的半行要留到下一段接上';
}
// endregion byte-cuts
