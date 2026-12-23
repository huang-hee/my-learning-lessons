/** 切换任务时，取消请求和核对访问编号各自挡住了什么 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// region server
/** A 的原文要等 80 毫秒，B 的 10 毫秒；abandoned 记下写到一半对方就走了的请求 */
let abandoned = 0;
const server = createServer((request, response) => {
  const slow = request.url === '/a';
  const timer = setTimeout(() => response.end(slow ? 'A 的原文' : 'B 的原文'), slow ? 80 : 10);
  response.on('close', () => {
    if (!response.writableEnded) abandoned++;
    clearTimeout(timer);
  });
});
// endregion server

// region open
interface Options {
  cancel: boolean;
  checkVisit: boolean;
  parseMs?: number;
}

function createPanel(base: string, { cancel, checkVisit, parseMs = 0 }: Options) {
  // 编号只在这个面板里不重复；会换账号或换面板时，要连账号和任务一起比
  const panel = { visit: 0, text: '' };
  let controller = new AbortController();

  async function open(path: string): Promise<void> {
    if (cancel) controller.abort();
    controller = new AbortController();
    const visit = ++panel.visit;
    panel.text = '加载中';
    try {
      const response = await fetch(base + path, { signal: controller.signal });
      const text = await response.text();
      if (text.startsWith('A')) await sleep(parseMs); // 解析长文档，不认 signal
      if (checkVisit && visit !== panel.visit) return;
      panel.text = text;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'AbortError') throw error;
    }
  }
  return { panel, open };
}
// endregion open

// region acts
async function act(name: string, options: Options, leaveAfter: number): Promise<void> {
  abandoned = 0;
  const { panel, open } = createPanel(base, options);
  const first = open('/a');
  await sleep(leaveAfter);
  const second = open('/b');
  await Promise.all([first, second]);
  console.log(`${name}：面板显示「${panel.text}」，服务端省下 ${abandoned} 次`);
}

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

console.log('A 还没返回就切到 B');
await act('  两样都不做', { cancel: false, checkVisit: false }, 20);
await act('  只核对编号', { cancel: false, checkVisit: true }, 20);
await act('  只取消请求', { cancel: true, checkVisit: false }, 20);
console.log('A 已经返回，正在解析时切到 B');
const parsing = { cancel: true, parseMs: 150 };
await act('  只取消请求', { ...parsing, checkVisit: false }, 200);
await act('  两样都做', { ...parsing, checkVisit: true }, 200);
server.close();
// endregion acts
