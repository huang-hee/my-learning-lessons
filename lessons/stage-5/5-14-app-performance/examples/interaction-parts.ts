// 三个按钮，慢在三个不同的地方。各点一次，看一次交互的三段。
//   node examples/interaction-parts.ts
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openBrowser } from '../../5-8-react-flow-basics/dev/browser.ts';

// region page
const page = `<!doctype html>
<button id="busy">别的任务占着主线程</button>
<button id="handler">处理函数里算了很久</button>
<button id="layout">处理函数很快，要排版的东西很多</button>
<ol id="rows"></ol>
<script>
  const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };
  // 点之前 20 毫秒开始一个 200 毫秒的任务，点击要等它做完
  busy.onpointerenter = () => setTimeout(() => spin(200), 20);
  handler.onclick = () => spin(200);
  layout.onclick = () => {
    rows.innerHTML = '<li>差旅住宿每晚上限 650 元，超出部分由本人承担。</li>'.repeat(40000);
  };
</script>`;
// endregion page

const server = createServer((_, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const browser = await openBrowser();

for (const id of ['busy', 'handler', 'layout']) {
  const tab = await browser.newPage({ width: 900, height: 600 });
  await tab.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  // region measure
  await tab.run(() => {
    const events: PerformanceEventTiming[] = [];
    Object.assign(globalThis, { events });
    new PerformanceObserver((list) => {
      events.push(...(list.getEntries() as PerformanceEventTiming[]));
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
  });
  // endregion measure
  const at = await tab.run((id: string) => {
    const { x, y } = document.getElementById(id)!.getBoundingClientRect();
    return { x: x + 10, y: y + 10 };
  }, id);
  await tab.move(at);
  await new Promise((done) => setTimeout(done, 40));
  void tab.down(at);
  await tab.up(at);
  await tab.settle();
  await new Promise((done) => setTimeout(done, 300));
  // region parts
  const line = await tab.run((id: string) => {
    const events = (globalThis as unknown as { events: PerformanceEventTiming[] }).events;
    const [slowest] = events
      .filter((event) => event.interactionId)
      .sort((left, right) => right.duration - left.duration);
    if (!slowest) return '没有超过 16 ms 的交互';
    const painted = slowest.startTime + slowest.duration;
    const same = events.filter(
      (event) => Math.abs(event.startTime + event.duration - painted) <= 8,
    );
    const start = Math.min(...same.map((event) => event.processingStart));
    const end = Math.max(...same.map((event) => event.processingEnd));
    const parts = [start - slowest.startTime, end - start, Math.max(0, painted - end)].map(
      Math.round,
    );
    const name = document.getElementById(id)!.textContent;
    return `${name}\n  一共 ${slowest.duration} ms：等待 ${parts[0]}，处理 ${parts[1]}，呈现 ${parts[2]}`;
  }, id);
  // endregion parts
  console.log(line);
  await tab.close();
}
await browser.close();
server.close();
