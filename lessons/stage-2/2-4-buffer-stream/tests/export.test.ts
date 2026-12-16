import { Readable } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { afterAll, test } from 'vitest';
import { logSource, makePeriod, periodsFor, type Message } from '../dev/data.ts';
import {
  collectingSink,
  describeError,
  fail,
  loadExport,
  outputLines,
  sourceOf,
  within,
} from './support.ts';

const { exportMessages } = await loadExport();
type Stats = Awaited<ReturnType<typeof exportMessages>>;

/**
 * 被测代码里没人接住的 Promise 拒绝和错误事件：判题自己记下来，在出错和取消的要求里说明。
 * 这期间先摘下测试工具的处理函数，免得它把这些错误当成一条额外的「要求」显示出来，结束时装回去。
 */
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
const saved = {
  unhandledRejection: process.listeners('unhandledRejection'),
  uncaughtException: process.listeners('uncaughtException'),
};
for (const event of ['unhandledRejection', 'uncaughtException'] as const) {
  process.removeAllListeners(event);
  process.on(event, onUnhandled);
}
afterAll(() => {
  for (const event of ['unhandledRejection', 'uncaughtException'] as const) {
    process.off(event, onUnhandled);
    for (const listener of saved[event])
      process.on(event, listener as (...args: unknown[]) => void);
  }
});

// region sample
const messages: Message[] = [
  {
    id: 'm1',
    sessionId: 's-1',
    role: 'user',
    content: '你好，我的手机号是 13812345678',
    createdAt: '2026-01-01T00:00:01.000Z',
  },
  {
    id: 'm2',
    sessionId: 's-2',
    role: 'user',
    content: '帮我写一首诗',
    createdAt: '2026-01-01T00:00:02.000Z',
  },
  {
    id: 'm3',
    sessionId: 's-1',
    role: 'assistant',
    content: '好的，回执发到 a@example.com',
    createdAt: '2026-01-01T00:00:03.000Z',
  },
  {
    id: 'm4',
    sessionId: 's-3',
    role: 'assistant',
    content: '春眠不觉晓',
    createdAt: '2026-01-01T00:00:04.000Z',
  },
  {
    id: 'm5',
    sessionId: 's-1',
    role: 'user',
    content: '再见 👋',
    createdAt: '2026-01-01T00:00:05.000Z',
  },
  {
    id: 'm6',
    sessionId: 's-2',
    role: 'assistant',
    content: '处处闻啼鸟',
    createdAt: '2026-01-01T00:00:06.000Z',
  },
];
const onlySession1 = (message: Message) => message.sessionId === 's-1';
const hidePhone = (message: Message): Message => ({
  ...message,
  content: message.content.replace(/\d{11}/g, '***********'),
});
// endregion sample

const sampleText = messages.map((message) => JSON.stringify(message)).join('\n') + '\n';
const sampleBytes = Buffer.from(sampleText);
const expectedLines = messages
  .filter(onlySession1)
  .map((message) => JSON.stringify(hidePhone(message)));
const expectedStats: Stats = { lines: 6, exported: 3, filtered: 3, badLines: [] };

function showStats(stats: Stats): string {
  return JSON.stringify(stats);
}

function showLines(lines: readonly string[]): string {
  return lines.length === 0 ? '（没有内容）' : lines.map((line) => line.slice(0, 60)).join(' | ');
}

/** 跑一次导出；被测代码抛错时按三段说明报出来 */
async function exportPieces(
  pieces: readonly Buffer[],
  what: string,
): Promise<{ stats: Stats; lines: string[] }> {
  const sink = collectingSink();
  const done = exportMessages(sourceOf(pieces), sink, { filter: onlySession1, redact: hidePhone });
  const result = await within(
    done.then(
      (stats) => ({ stats }),
      (error: unknown) => ({ error }),
    ),
    5000,
  );
  if (result === 'timeout') {
    fail(`${what}：5 秒内导出既没有完成也没有出错`, '导出完成', '一直没有结束');
  }
  if ('error' in result) {
    fail(`${what}：exportMessages 抛出了错误`, '导出完成', describeError(result.error));
  }
  let lines: string[];
  try {
    lines = outputLines(sink);
  } catch (error) {
    fail(`${what}：写到目标的内容不是合法的 gzip 数据`, '能解压', describeError(error));
  }
  return { stats: result.stats, lines };
}

test('导出的内容正确：按条件过滤、脱敏、gzip 压缩，统计数字对得上', async () => {
  const { stats, lines } = await exportPieces([sampleBytes], '整段一次送进去');
  if (lines.join('\n') !== expectedLines.join('\n')) {
    fail(
      '目标里解压出来的内容不对：只留下 filter 返回 true 的消息，每条先经过 redact，再写成一行 JSON',
      showLines(expectedLines),
      showLines(lines),
    );
  }
  if (showStats(stats) !== showStats(expectedStats)) {
    fail(
      '返回的统计不对：lines 是非空行数，exported 是写出的条数，filtered 是被 filter 排除的条数',
      showStats(expectedStats),
      showStats(stats),
    );
  }
});

test('一行被切在任意位置（包括汉字中间）结果都一样', async () => {
  for (let cut = 1; cut < sampleBytes.length; cut += 1) {
    const pieces = [sampleBytes.subarray(0, cut), sampleBytes.subarray(cut)];
    // 后一片以 10xxxxxx 开头，说明切点落在一个多字节字符中间
    const inChar = (sampleBytes[cut]! & 0xc0) === 0x80;
    const where = `在第 ${cut} 个字节处切成两片${inChar ? '（切在一个汉字或表情的字节中间）' : ''}`;
    const { stats, lines } = await exportPieces(pieces, where);
    if (
      lines.join('\n') !== expectedLines.join('\n') ||
      showStats(stats) !== showStats(expectedStats)
    ) {
      fail(
        `${where}，结果和不切时不一样。一片的末尾不一定是一行的末尾，没遇到换行的半行要留到下一片；字节转文字也要跨片，${inChar ? '一个字的几个字节分在两片里时，单独转换每一片会变成乱码，用同一个 StringDecoder 接着解码' : '用同一个 StringDecoder 接着解码'}`,
        `${showLines(expectedLines)}；统计 ${showStats(expectedStats)}`,
        `${showLines(lines)}；统计 ${showStats(stats)}`,
      );
    }
  }
});

test('最后一行没有换行符也会导出', async () => {
  const withoutNewline = Buffer.from(sampleText.replace(/\n$/, ''));
  // 最后一行恰好切在第二片里，前一片结束时它还没有换行
  const cut = withoutNewline.lastIndexOf('\n') + 5;
  const { stats, lines } = await exportPieces(
    [withoutNewline.subarray(0, cut), withoutNewline.subarray(cut)],
    '日志的最后一行后面没有换行符',
  );
  if (lines.join('\n') !== expectedLines.join('\n') || stats.lines !== expectedStats.lines) {
    fail(
      '日志最后一行后面没有换行符时，这一行被丢掉了：源读完时，还没遇到换行的那半行就是最后一行，也要处理',
      `${showLines(expectedLines)}；lines ${expectedStats.lines}`,
      `${showLines(lines)}；lines ${stats.lines}`,
    );
  }
});

// region bad-lines
const badText = [
  JSON.stringify(messages[0]),
  '{"id": "m7", "content": "写了一半',
  JSON.stringify(messages[2]),
  '',
  'null',
  '{"id":"m8","sessionId":"s-1","role":"robot","content":"","createdAt":""}',
  JSON.stringify(messages[4]),
  '',
].join('\n');
// endregion bad-lines

test('坏行记下行号并跳过，不让整个导出失败', async () => {
  const sink = collectingSink();
  const outcome = await within(
    exportMessages(sourceOf([Buffer.from(badText)]), sink).then(
      (stats) => ({ stats }),
      (error: unknown) => ({ error }),
    ),
    5000,
  );
  if (outcome === 'timeout') fail('5 秒内导出既没有完成也没有出错', '导出完成', '一直没有结束');
  if ('error' in outcome) {
    fail(
      '日志里有一行不是合法的消息，整个导出就失败了。几百万行的日志里总会有几行坏的，要把解析放进 try/catch：记下行号、跳过这一行，接着处理后面的',
      '导出完成，badLines 是 [2,5,6]',
      `exportMessages 抛出 ${describeError(outcome.error)}`,
    );
  }
  const { stats } = outcome;
  const lines = outputLines(sink);
  if (JSON.stringify(stats.badLines) !== '[2,5,6]' || stats.lines !== 6 || lines.length !== 3) {
    fail(
      '坏行的统计不对。行号从 1 开始，空行也占一个行号但不算坏行；JSON 写坏的、不是对象的、字段不对的都是坏行',
      'badLines [2,5,6]，lines 6，写出 3 条',
      `badLines ${JSON.stringify(stats.badLines)}，lines ${stats.lines}，写出 ${lines.length} 条`,
    );
  }
});

const MB = 1024 * 1024;

test('目标很慢时，源被读取的量有上限', async () => {
  const period = makePeriod();
  const periods = periodsFor(48, period);
  let read = 0;
  const source = logSource(period, periods, { onRead: (bytes) => (read = bytes) });
  const sink = collectingSink({ stuck: true });
  const controller = new AbortController();
  const done = exportMessages(source, sink, { signal: controller.signal });
  done.catch(() => {});
  // 目标卡住不动。等源不再被读（连续 500 毫秒没有变化），或者读的量超过上限
  const LIMIT = 8 * MB;
  let last = -1;
  let stableSince = Date.now();
  const deadline = Date.now() + 15_000;
  while (read <= LIMIT && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (read !== last) {
      last = read;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= 500) {
      break;
    }
  }
  controller.abort();
  source.destroy();
  sink.destroy();
  if (read > LIMIT) {
    fail(
      '目标一个字节都写不进去，源却还在被一直读，读进来的数据全堆在内存里。没有接上背压：write() 返回 false 后要等 drain 再写；用 pipeline 串起来，或者用 for await 逐片读、逐片等写完',
      `源最多被读 ${LIMIT / MB} MB（各段缓冲区加起来通常不到 1 MB）`,
      `源被读了 ${(read / MB).toFixed(1)} MB（源一共 ${((period.buffer.length * periods) / MB).toFixed(0)} MB）`,
    );
  }
});

/** 出错之后等几轮事件循环，让被测代码里没接住的拒绝有机会冒出来 */
async function settle(): Promise<void> {
  for (let round = 0; round < 3; round += 1) await tick();
}

function isCausedBy(error: unknown, expected: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (current === expected) return true;
  }
  return error === expected;
}

/** 三个流的状态：源、接在目标前面的那一段（如果有）、目标 */
function streamStates(
  source: Readable,
  sink: ReturnType<typeof collectingSink>,
): { closed: boolean; text: string } {
  const upstream = sink.upstream;
  const parts = [
    ['源', source.destroyed],
    ...(upstream === undefined ? [] : [['接在目标前面的流', upstream.destroyed] as const]),
    ['目标', sink.destroyed],
  ] as const;
  return {
    closed: parts.every(([, destroyed]) => destroyed),
    text: parts.map(([name, destroyed]) => `${name}${destroyed ? '已关闭' : '没关闭'}`).join('，'),
  };
}

async function expectFailure(
  what: string,
  source: Readable,
  sink: ReturnType<typeof collectingSink>,
  start: () => Promise<Stats>,
  expectedError: Error,
): Promise<void> {
  const before = unhandled.length;
  const outcome = await within(
    start().then(
      () => ({ error: undefined, resolved: true }),
      (error: unknown) => ({ error, resolved: false }),
    ),
    5000,
  );
  await settle();
  if (outcome === 'timeout') {
    fail(
      `${what}后，5 秒内导出既没有结束也没有报错，调用方会一直等下去。.pipe() 不会把一段的错误传给其他段，等目标结束的 Promise 永远等不到；用 pipeline 串起来，任何一段出错它都会拒绝`,
      '返回的 Promise 以这个错误拒绝',
      `一直没有结束；${streamStates(source, sink).text}`,
    );
  }
  if (outcome.resolved || !isCausedBy(outcome.error, expectedError)) {
    fail(
      `${what}后，错误没有交给调用方：返回的 Promise 要以这个错误拒绝`,
      `以「${expectedError.message}」拒绝`,
      outcome.resolved ? '正常完成了' : `以 ${describeError(outcome.error)} 拒绝`,
    );
  }
  const states = streamStates(source, sink);
  if (!states.closed) {
    fail(
      `${what}后，还有流没有关闭。出错的那一段会自己销毁，其他段要有人去关：.pipe() 和自己写的循环都不管，源出错时目标一直开着，目标出错时源还停在那里，文件句柄和缓冲区都不会释放。用 pipeline 串起来，它会销毁所有的流`,
      '源、目标和中间的流都已关闭（destroyed 为 true）',
      states.text,
    );
  }
  const leaked = unhandled.slice(before);
  if (leaked.length > 0) {
    fail(
      `${what}后出现了没人接住的 Promise 拒绝。在服务端，它默认会让整个进程退出`,
      '没有未处理的拒绝',
      leaked.map(describeError).join('；'),
    );
  }
}

test('源出错或目标出错时，三个流都关闭，错误交给调用方', async () => {
  const sourceError = new Error('读日志时磁盘出错');
  const failingSource = Readable.from(
    (async function* () {
      yield sampleBytes;
      await tick(); // 读到一半，等一轮磁盘
      yield sampleBytes;
      throw sourceError;
    })(),
    { objectMode: false },
  );
  const sink1 = collectingSink();
  await expectFailure(
    '源出错',
    failingSource,
    sink1,
    () => exportMessages(failingSource, sink1),
    sourceError,
  );

  const sinkError = new Error('目标磁盘满了');
  const period = makePeriod();
  const bigSource = logSource(period, periodsFor(16, period));
  const sink2 = collectingSink({ failOnWrite: 1, error: sinkError });
  await expectFailure(
    '目标出错',
    bigSource,
    sink2,
    () => exportMessages(bigSource, sink2),
    sinkError,
  );
});

test('调用 abort 后导出很快停下，三个流都关闭，Promise 以取消拒绝', async () => {
  const period = makePeriod();
  let read = 0;
  const source = logSource(period, periodsFor(48, period), { onRead: (bytes) => (read = bytes) });
  // 目标每写一片要等 5 毫秒，导出要很久才能做完
  const sink = collectingSink();
  const write = sink._write.bind(sink);
  sink._write = (chunk, encoding, callback) => {
    setTimeout(() => write(chunk, encoding, callback), 5);
  };
  const controller = new AbortController();
  const reason = new Error('用户点了取消');
  const before = unhandled.length;
  const done = exportMessages(source, sink, { signal: controller.signal }).then(
    () => ({ error: undefined, resolved: true }),
    (error: unknown) => ({ error, resolved: false }),
  );
  // 等目标收到第一片，说明导出已经在跑了
  const started = Date.now();
  while (sink.writes === 0 && read < 48 * MB && Date.now() - started < 5000) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  controller.abort(reason);
  const outcome = await within(done, 3000);
  await settle();
  if (outcome === 'timeout') {
    source.destroy();
    sink.destroy();
    fail(
      '调用 abort 之后 3 秒，导出还没有停下。signal 要交给 pipeline（最后一个参数 { signal }），它会在取消时销毁所有的流',
      '很快以取消拒绝',
      `3 秒后还在跑；源已经被读了 ${(read / MB).toFixed(1)} MB`,
    );
  }
  if (outcome.resolved) {
    fail(
      '调用了 abort，导出却正常完成了：取消被忽略了。signal 要交给 pipeline',
      '以取消拒绝',
      '正常完成',
    );
  }
  const error = outcome.error;
  const isAbort =
    isCausedBy(error, reason) || (error instanceof Error && error.name === 'AbortError');
  if (!isAbort) {
    fail(
      '取消后返回的 Promise 拒绝了，但不是因为取消：调用方分不清是用户取消还是真的出错',
      `以取消原因（「${reason.message}」）或者 AbortError 拒绝`,
      describeError(error),
    );
  }
  const states = streamStates(source, sink);
  if (!states.closed) {
    fail('取消后还有流没有关闭', '源、目标和中间的流都已关闭（destroyed 为 true）', states.text);
  }
  const leaked = unhandled.slice(before);
  if (leaked.length > 0) {
    fail(
      '取消后出现了没人接住的 Promise 拒绝',
      '没有未处理的拒绝',
      leaked.map(describeError).join('；'),
    );
  }
});
