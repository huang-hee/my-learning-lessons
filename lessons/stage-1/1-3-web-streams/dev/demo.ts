// 1.3 示例：用 lines() 读一段字节流，看切行、背压和取消。
// pnpm lesson demo 1.3 运行参考答案；加 --mine 运行 workspace 里自己的代码。
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type * as LinesModule from '../solution/src/lines.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { lines } = (await import(join(target, 'src', 'lines.ts'))) as typeof LinesModule;
const encoder = new TextEncoder();

/** 把字节按给定的位置切成几片，做成一个字节流 */
function bytesIn(pieces: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(piece);
      controller.close();
    },
  });
}

/** 一个能数出被读了几次的字节源：每次被拉取给一行，最多 10000 行 */
function countingSource() {
  const state = { pulls: 0, cancelled: '' };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulls += 1;
      controller.enqueue(encoder.encode(`event: delta\ndata: 第 ${state.pulls} 段\n\n`));
      if (state.pulls >= 10_000) controller.close();
    },
    cancel(reason) {
      state.cancelled = String(reason);
    },
  });
  return { body, state };
}

console.log('① 按行切开：一段 SSE 文本被切成 5 片，切点落在汉字中间和 \\r\\n 中间');
const bytes = encoder.encode('event: delta\r\ndata: 你好\r\n\r\n: 心跳\n\ndata: [DONE]\n\n');
const cuts = [0, 13, 22, 29, 40, bytes.length];
const pieces = cuts.slice(1).map((end, index) => bytes.slice(cuts[index], end));
pieces.forEach((piece, index) => console.log(`  第 ${index + 1} 片：${piece.length} 个字节`));
console.log('  lines() 读出的每一行（JSON 形式，空行显示为 ""）：');
for await (const line of lines(bytesIn(pieces))) console.log(`    ${JSON.stringify(line)}`);

console.log('\n② 背压：上游能给 10000 段，下游每 100 毫秒才读一行，一共读 5 行');
console.log(
  '  正确的实现：上游只比下游多读几片；一口气读完的实现，读到第 2 行时上游已经被读了 10000 次。',
);
{
  const { body, state } = countingSource();
  const reader = lines(body).getReader();
  for (let read = 1; read <= 5; read += 1) {
    const { value } = await reader.read();
    console.log(
      `  下游读了第 ${read} 行 ${JSON.stringify(value)}，此时上游一共被读了 ${state.pulls} 次`,
    );
    await sleep(100);
  }
  await reader.cancel();
}

console.log('\n③ 取消：下游读了 2 行就不要了，调用 cancel("不看了")');
console.log(
  '  正确的实现：取消一路传到上游，上游收到同样的原因（对网络请求来说就是中断这个请求）。',
);
{
  const { body, state } = countingSource();
  const reader = lines(body).getReader();
  await reader.read();
  await reader.read();
  await reader.cancel('不看了');
  await sleep(20);
  console.log(
    state.cancelled === ''
      ? '  上游没有收到取消：它会一直开着'
      : `  上游收到取消，原因：${state.cancelled}`,
  );
}
