// 在 Node 里比较几种「让出」：让出 20 次花多久，期间一个先排好的定时器能不能插进来。
// 在课程目录 lessons/stage-1/1-1-event-loop-rendering 下运行：node examples/yield-in-node.ts
// 浏览器里的对比在示例页的第 ③ 部分（pnpm lesson demo 1.1）。

// region ways
const channel = new MessageChannel();
const ways: [string, () => Promise<unknown>][] = [
  ['await Promise.resolve()', () => Promise.resolve()],
  ['setTimeout(0)', () => new Promise((resolve) => setTimeout(resolve, 0))],
  [
    'MessageChannel',
    () =>
      new Promise((resolve) => {
        channel.port1.once('message', resolve);
        channel.port2.postMessage(null);
      }),
  ],
];
// endregion ways

// region measure
for (const [label, yieldOnce] of ways) {
  await yieldOnce(); // 先空跑一次，不把第一次的准备开销算进去
  let timerRanAt = -1; // 定时器执行时，已经让出了几次
  let count = 0;
  setTimeout(() => (timerRanAt = count), 0);
  const start = performance.now();
  for (; count < 20; count += 1) await yieldOnce();
  const elapsed = performance.now() - start;
  await new Promise((resolve) => setTimeout(resolve, 5)); // 等定时器一定执行完
  const timer = timerRanAt === 20 ? '20 次都让完了才执行' : `第 ${timerRanAt + 1} 次让出时就执行了`;
  console.log(
    `${label.padEnd(24)} 让出 20 次用了 ${elapsed.toFixed(1).padStart(4)} 毫秒，先排的定时器${timer}`,
  );
}
channel.port1.close();
// endregion measure

console.log(
  `Node 里有全局的 scheduler 吗？${typeof (globalThis as { scheduler?: unknown }).scheduler}`,
);
