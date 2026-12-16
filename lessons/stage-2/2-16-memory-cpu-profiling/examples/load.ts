// 给示例服务加压：打开消息、流式回复各 N 次，最后打印服务的内存。
// 先另开一个终端启动服务（node src/main.ts），再在课程目录下运行：node examples/load.ts 1000
// 第二个参数是从第几条消息开始打开，默认接着上次往后：每次打开的都是没打开过的消息。

const total = Number(process.argv[2] ?? 1000);
const base = process.env['BASE_URL'] ?? 'http://127.0.0.1:5476';
const startAt = Number(process.argv[3] ?? Date.now() % 1_000_000);

let next = 0;
async function worker(): Promise<void> {
  while (next < total) {
    const i = next++;
    await (await fetch(`${base}/api/messages/msg_${startAt + i}/html`)).text();
    await (await fetch(`${base}/api/sessions/ses_${i}/reply`, { method: 'POST' })).text();
  }
}

const started = performance.now();
await Promise.all(Array.from({ length: 8 }, worker));
const memory = (await (await fetch(`${base}/debug/memory`)).json()) as Record<string, number>;
console.log(
  `${total} 次打开消息、${total} 次流式回复，用时 ${((performance.now() - started) / 1000).toFixed(1)} 秒`,
);
console.log(
  `服务的内存（MB）：rss ${memory['rss']}，heapTotal ${memory['heapTotal']}，heapUsed ${memory['heapUsed']}`,
);
