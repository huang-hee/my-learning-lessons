// 用真实的鼠标和键盘操作一张小画布，打印每一步画布交出来的回调。
//   node dev/trace.ts
import { openBrowser } from './browser.ts';
import { FlowPage } from './flow-page.ts';
import { bundle, serve } from './serve.ts';

declare global {
  var __trace: string[];
}

const server = await serve(await bundle(`${import.meta.dirname}/../examples/trace`));
const browser = await openBrowser();
const page = await browser.newPage({ width: 1000, height: 600 });
await page.goto(server.url);
const flow = new FlowPage(page, (problem) => problem);
await flow.waitUntilReady();

async function step(name: string, run?: () => Promise<unknown>) {
  await run?.();
  const lines = await page.run(() => globalThis.__trace.splice(0));
  console.log(`\n${name}`);
  for (const line of lines) console.log(`  ${line}`);
}

await step('打开页面');
await step('点一下 b', () => flow.clickNode('b'));
await step('按一次右方向键', () => page.press('ArrowRight'));
await step('没有选中 a，直接按住它移动 3 次再松手', async () => {
  const from = await flow.nodeCenter('a');
  await page.drag(from, { x: from.x + 30, y: from.y }, { steps: 3 });
});
await step('按住 Shift 框住 a 和 b', () => flow.selectArea({ x: 400, y: 260 }, { x: 10, y: 10 }));
await step('按住选区移动 2 次再松手', async () => {
  const from = await flow.nodeCenter('a');
  await page.drag(from, { x: from.x + 20, y: from.y }, { steps: 2 });
});
await step('点画布空白处', async () => page.click(await flow.canvasPoint(600, 500)));
await step('从 b 的输出端口拖线到 c', () => flow.connect('b', 'c'));
await step('选中 b，按退格键', async () => {
  await flow.clickNode('b');
  await page.press('Backspace');
});

await browser.close();
await server.close();
