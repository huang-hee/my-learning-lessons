import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'vitest';
import type * as LinesModule from '../solution/src/lines.ts';
import { check, targetFile } from './support.ts';

const { splitLines, lines } = (await import(targetFile('lines.ts'))) as typeof LinesModule;

const LIMIT_MS = 2000;

const describe = (error: unknown) =>
  error instanceof Error ? `${error.name}：${error.message}` : String(error);

/**
 * 读一次，最多等 LIMIT_MS：流既不给数据也不结束时，给出可能的原因，而不是等到测试工具超时。
 * 读的时候流出错（被测代码抛了异常），也换成三段式的说明。
 */
async function readWithin<T>(
  reader: ReadableStreamDefaultReader<T>,
  what: string,
  soFar: readonly unknown[],
): Promise<Awaited<ReturnType<ReadableStreamDefaultReader<T>['read']>>> {
  let timer: NodeJS.Timeout | undefined;
  const stalled = new Promise<'stalled'>((resolve) => {
    timer = setTimeout(() => resolve('stalled'), LIMIT_MS);
  });
  let result: Awaited<ReturnType<ReadableStreamDefaultReader<T>['read']>> | 'stalled';
  try {
    result = await Promise.race([reader.read(), stalled]);
  } catch (error) {
    throw new Error(
      `${what}：读的时候流出错了，多半是 transform、flush 或 pull 里抛出了异常\n期望：读完所有行，流正常结束\n实际：读到 ${show(soFar)} 之后抛出 ${describe(error)}`,
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
  }
  if (result === 'stalled') {
    void reader.cancel().catch(() => {});
    throw new Error(
      `${what}：${LIMIT_MS / 1000} 秒内流既没有给出下一行，也没有结束。可能的原因：transform 或 pull 里没有 enqueue，pull 里既没 enqueue 也没关闭流，或者流结束时 flush 没有处理完\n` +
        `期望：读完所有行，流正常结束\n实际：读到 ${show(soFar)} 之后就停住了`,
    );
  }
  return result;
}

/** 读完整个流，收集每一行 */
async function collect(stream: ReadableStream<string>, what: string): Promise<string[]> {
  const reader = stream.getReader();
  const output: string[] = [];
  for (;;) {
    const { done, value } = await readWithin(reader, what, output);
    if (done) return output;
    output.push(value);
  }
}

/** 把几片文字依次送进 splitLines，收集输出的每一行 */
async function split(chunks: readonly string[]): Promise<string[]> {
  const source = new ReadableStream<string>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return collect(source.pipeThrough(splitLines()), `输入的几片是 ${show(chunks)}`);
}

/** 把字节分成几片，交给 lines()，收集输出的每一行 */
async function readLines(pieces: readonly Uint8Array[]): Promise<string[]> {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces) controller.enqueue(piece);
      controller.close();
    },
  });
  return collect(lines(body), `把字节分成 ${pieces.length} 片交给 lines()`);
}

const show = (value: unknown) => JSON.stringify(value);

/** 逐个对比：输入的几片文字 → 期望的行 */
async function expectLines(cases: [string[], string[]][], message: string) {
  for (const [chunks, expected] of cases) {
    const actual = await split(chunks);
    check(
      show(actual) === show(expected),
      `${message}。输入的几片是 ${show(chunks)}`,
      show(expected),
      show(actual),
    );
  }
}

test('按 \\n、\\r\\n、\\r 三种换行切开，一行分在几片里时拼成一行', async () => {
  await expectLines(
    [
      [['甲\n乙\r\n丙\r丁\n'], ['甲', '乙', '丙', '丁']],
      [
        ['第一', '行\n第', '二行\n'],
        ['第一行', '第二行'],
      ],
      [
        ['data: 你好\r\nda', 'ta: 再见\r\n'],
        ['data: 你好', 'data: 再见'],
      ],
    ],
    '三种换行都要认；一行被分在几片里时，要等到换行才算一行，先把前半段留着',
  );
});

test('\\r\\n 被分在两片里时只算一个换行', async () => {
  await expectLines(
    [
      [
        ['甲\r', '\n乙\n'],
        ['甲', '乙'],
      ],
      [
        ['甲\r', '', '\n乙\n'],
        ['甲', '乙'],
      ],
      [
        ['甲\r', '乙\n'],
        ['甲', '乙'],
      ],
      // 流以单独的 \r 结尾：它也是换行，最后一行不能带着 \r
      [['甲\r'], ['甲']],
      [['甲\n乙\r'], ['甲', '乙']],
    ],
    '上一片以 \\r 结尾时，它可能是 \\r\\n 的前半个：下一片以 \\n 开头就是同一个换行，不能多出一个空行；下一片不以 \\n 开头，这个 \\r 自己就是换行',
  );
  // 同一段文本在每一个位置切成两片，结果都要和不切时一样
  const text = 'a\r\nb\rc\nd\r\n\r\ne';
  const expected = ['a', 'b', 'c', 'd', '', 'e'];
  for (let cut = 1; cut < text.length; cut += 1) {
    const chunks = [text.slice(0, cut), text.slice(cut)];
    const actual = await split(chunks);
    check(
      show(actual) === show(expected),
      `同一段文本在第 ${cut} 个字符处切开后，结果和不切时不一样。输入的两片是 ${show(chunks)}`,
      show(expected),
      show(actual),
    );
  }
});

test('空行保留', async () => {
  await expectLines(
    [
      [['甲\n\n乙\n'], ['甲', '', '乙']],
      [['\n\n'], ['', '']],
    ],
    '两个换行之间的空行也是一行，要原样输出：后面 1.4 的 SSE 解析器就靠空行分隔事件',
  );
});

test('最后一行没有换行也输出，结尾的换行不多出空行', async () => {
  await expectLines(
    [
      [
        ['甲\n乙', '丙'],
        ['甲', '乙丙'],
      ],
      [['甲\n'], ['甲']],
      [[], []],
    ],
    '流结束时还留着的半行，要在 flush 里输出；文本以换行结尾时，后面没有内容，不要多输出一个空行',
  );
});

test('一个汉字的字节被分在两片里，也能正确解码', async () => {
  const bytes = new TextEncoder().encode('第一行\n汉字\n最后');
  const expected = ['第一行', '汉字', '最后'];
  // 在每一个字节处切成两片：汉字占 3 个字节，很多切点落在一个字的中间
  for (let cut = 1; cut < bytes.length; cut += 1) {
    const actual = await readLines([bytes.slice(0, cut), bytes.slice(cut)]);
    check(
      show(actual) === show(expected),
      `字节在第 ${cut} 个字节处切开后解码出错：每一片单独 decode 会把半个汉字变成乱码。用 TextDecoderStream（或 decode 时传 { stream: true }）`,
      show(expected),
      show(actual),
    );
  }
});

/** 一个能数出被读了几次的字节源：每次 pull 给一行，最多 10000 行 */
function countingSource() {
  const state = { pulls: 0, cancelled: false, reason: undefined as unknown };
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulls += 1;
      controller.enqueue(encoder.encode(`第 ${state.pulls} 行\n`));
      if (state.pulls >= 10_000) controller.close();
    },
    cancel(reason) {
      state.cancelled = true;
      state.reason = reason;
    },
  });
  return { body, state };
}

test('下游不读时，上游很快停下，不会被一直读下去', async () => {
  const { body, state } = countingSource();
  const reader = lines(body).getReader();
  const first = await readWithin(reader, '从 lines() 读第一行', []);
  await sleep(50); // 下游一行都不再读，给上游足够的时间
  check(first.value === '第 1 行', 'lines() 读出的第一行不对', '第 1 行', show(first.value));
  check(
    state.pulls <= 20,
    '下游只读了 1 行，上游却被读了很多片：自己写循环一口气读完再 enqueue，不管下游要不要，数据全堆在队列里。用 pipeThrough 串起来，背压会一路传到上游',
    '上游被读的次数停在几次（不超过 20）',
    `被读了 ${state.pulls} 次`,
  );
  await reader.cancel();
});

test('下游取消时，上游收到取消和原因', async () => {
  const { body, state } = countingSource();
  const reader = lines(body).getReader();
  await readWithin(reader, '从 lines() 读第一行', []);
  await reader.cancel('不看了');
  await sleep(20);
  check(
    state.cancelled,
    '下游取消了，上游的 cancel 没有被调用：上游会一直开着（对网络来说就是连接不断开）。pipeThrough 会把取消一路传上去；自己读的话要在 cancel 里调用 reader.cancel(reason)',
    '上游的 cancel 被调用',
    '没有被调用',
  );
  check(
    state.reason === '不看了',
    '上游收到的取消原因要和下游给的一样，方便排查是谁、为什么取消的',
    show('不看了'),
    show(state.reason),
  );
});
