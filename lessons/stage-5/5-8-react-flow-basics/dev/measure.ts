// 量大图上拖一个节点的代价：每次移动重新渲染了几个节点组件，主线程忙了多久。
//   node dev/measure.ts [节点数…]
//   node dev/measure.ts --mine [课号]    量 workspace 里自己的画布，不写课号就是 5.8
import { existsSync } from 'node:fs';
import { openBrowser, type Page } from './browser.ts';
import { installRenderCounter } from './renders.ts';
import { bundle, serve } from './serve.ts';

const variants = {
  good: '回调和 nodeTypes 的引用不变，节点组件用 memo',
  plain: '同上，去掉 memo',
  handler: 'onNodeClick 写成行内函数',
  'plain-handler': 'onNodeClick 写成行内函数，去掉 memo',
  data: '每次渲染给所有节点换新的 data',
  'use-nodes': '节点组件里调用 useNodes()',
  types: 'nodeTypes 在渲染里新建',
  page: '节点列表放在页面组件，旁边有一份大纲',
  slice: '大纲只订阅标题',
  visible: '第一行加 onlyRenderVisibleElements',
  uncontrolled: '非受控：defaultNodes',
};
const MOVES = 30;
const ROUNDS = 5;

const [first, lesson = '5.8'] = process.argv.slice(2);
const mine = first === '--mine';
const counts = mine ? [] : process.argv.slice(2).map(Number);
const root = `${import.meta.dirname}/../${mine ? `../../../workspace/${lesson}` : 'examples/perf'}`;
if (!existsSync(root)) {
  console.error(`没有 workspace/${lesson}。先运行 pnpm lesson start ${lesson}`);
  process.exit(1);
}
const files = await bundle(root, 'production');
const server = await serve(files);
const browser = await openBrowser({ unlimitedFrames: false });

async function metrics(page: Page) {
  const { metrics } = await page.send<{ metrics: { name: string; value: number }[] }>(
    'Performance.getMetrics',
  );
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value * 1000]));
}

function median(values: number[]) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

/** 不指定拖哪个节点时，拖页面上的第一个 */
async function measure(query = '', chosen?: string) {
  const page = await browser.newPage({ width: 1280, height: 800 });
  await page.beforeLoad(`(${installRenderCounter.toString()})()`);
  await page.send('Performance.enable');
  await page.goto(`${server.url}${query}`);
  await page.until(
    () => document.querySelector<HTMLElement>('.react-flow__node')?.style.visibility === 'visible',
    [],
    Boolean,
    60_000,
  );
  await page.settle();
  const mounted = await page.run(() => document.querySelectorAll('.react-flow__node').length);
  if (mounted === 0) throw new Error(`没有画出节点：${page.problems.join('\n')}`);

  const dragged =
    chosen ??
    (await page.run(
      () => document.querySelector<HTMLElement>('.react-flow__node')!.dataset['id']!,
    ));

  /** 从原位拖 MOVES 步再拖回来，返回平均每次移动的数字 */
  async function round(counting: boolean) {
    const box = await page.run((id: string) => {
      const { x, y } = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
      return { x, y };
    }, dragged);
    const from = { x: box.x + 60, y: box.y + 12 };
    const start = { x: from.x + 3, y: from.y };
    const end = { x: start.x + MOVES * 4, y: start.y + MOVES * 3 };
    await page.move(from);
    await page.down(from);
    // 先越过拖动阈值，不把选中节点那一次算进去
    await page.move(start);
    await page.settle();
    if (counting) await page.run(() => __renders.start());
    const before = await metrics(page);
    for (let step = 1; step <= MOVES; step++) {
      await page.move({ x: start.x + step * 4, y: start.y + step * 3 });
      await page.run(() => new Promise((resolve) => requestAnimationFrame(() => resolve(1))));
    }
    await page.settle();
    const after = await metrics(page);
    const report = await page.run(() => __renders.stop());
    await page.up(end);
    await page.drag(end, from);
    const spent = (name: string) => (after[name]! - before[name]!) / MOVES;
    const total = (record: Record<string, number>) =>
      Object.values(record).reduce((sum, value) => sum + value, 0) / MOVES;
    return {
      nodes: total(report.nodes),
      mounts: total(report.mounts),
      aside: report.aside / MOVES,
      task: spent('TaskDuration'),
      script: spent('ScriptDuration'),
      layout: spent('LayoutDuration') + spent('RecalcStyleDuration'),
    };
  }

  // 计数要遍历组件树，单独跑一轮，不混进计时
  const { nodes, mounts, aside } = await round(true);
  const rounds: Awaited<ReturnType<typeof round>>[] = [];
  for (let index = 0; index < ROUNDS; index++) rounds.push(await round(false));
  await page.close();
  const middle = (name: 'task' | 'script' | 'layout') =>
    median(rounds.map((value) => value[name])).toFixed(1);
  return {
    mounted,
    nodes,
    mounts,
    aside,
    task: middle('task'),
    script: middle('script'),
    layout: middle('layout'),
  };
}

if (mine) {
  const result = await measure();
  console.log(
    `workspace/${lesson}，${result.mounted} 个节点，拖动其中一个。以下是平均每次移动的数字`,
  );
  console.log(
    `  节点组件重新渲染 ${result.nodes.toFixed(1)} 个，重新挂载 ${result.mounts.toFixed(1)} 个`,
  );
  console.log(`  侧栏（aside 元素里的组件）渲染 ${result.aside.toFixed(1)} 次`);
  console.log(`  主线程 ${result.task} ms，其中脚本 ${result.script} ms`);
  await browser.close();
  await server.close();
  process.exit(0);
}

for (const count of counts.length ? counts : [1000, 5000]) {
  console.log(`\n${count} 个节点、${count - 1} 条边，拖动其中一个。以下是平均每次移动的数字`);
  for (const [variant, title] of Object.entries(variants)) {
    // 第 4 行第 3 列：离画布边缘够远，拖动时不会自动平移
    const dragged = `n${Math.ceil(Math.sqrt(count)) * 3 + 2}`;
    const result = await measure(`?variant=${variant}&count=${count}`, dragged);
    const extra = [
      result.mounts >= 0.5 ? `重新挂载 ${result.mounts.toFixed(0)} 个` : '',
      variant === 'page' || variant === 'slice' ? `大纲渲染 ${result.aside.toFixed(0)} 次` : '',
      variant === 'visible' ? `页面上有 ${result.mounted} 个节点` : '',
    ].filter(Boolean);
    console.log(
      `${title}\n    节点组件重新渲染 ${result.nodes.toFixed(0)} 个${extra.map((text) => `，${text}`).join('')}；主线程 ${result.task} ms，其中脚本 ${result.script}、样式和布局 ${result.layout}`,
    );
  }
}

// 选择器每次返回新数组：不是慢，是整页出错
const page = await browser.newPage({ width: 1280, height: 800 });
await page.goto(`${server.url}?variant=unstable&count=100`);
await page.until(
  () => document.querySelectorAll('.react-flow__node').length > 0,
  [],
  Boolean,
  3000,
);
const drawn = await page.run(() => document.querySelectorAll('.react-flow__node').length);
const [problem = '没有报错'] = page.problems;
console.log(`\n选择器返回新数组：画出 ${drawn} 个节点，${problem.split('\n')[0]}`);

await browser.close();
await server.close();
