// 四种操作：打开页面、流式回答、在筛选框打字、来回看不同的运行。测量和找瓶颈的脚本都用它们。
import type { Browser, Page } from '../../5-8-react-flow-basics/dev/browser.ts';

export type Conditions = { cpu: number; slowNetwork: boolean };
type Numbers = Record<string, number>;

/** 在页面脚本之前装上：记下长任务、交互和最大内容绘制 */
function installProbes() {
  const probes = { tasks: [] as number[], events: [] as PerformanceEventTiming[], lcp: 0 };
  Object.assign(globalThis, { __probes: probes });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) probes.tasks.push(entry.duration);
  }).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) probes.lcp = entry.startTime;
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((list) => {
    probes.events.push(...(list.getEntries() as PerformanceEventTiming[]));
  }).observe({ type: 'event', durationThreshold: 16, buffered: true } as PerformanceObserverInit);
}

type Probes = { tasks: number[]; events: PerformanceEventTiming[]; lcp: number };
declare global {
  var __probes: Probes;
}

export const median = (values: readonly number[]) =>
  values.toSorted((left, right) => left - right)[Math.floor(values.length / 2)] ?? 0;

export async function openPage(browser: Browser, url: string, { cpu, slowNetwork }: Conditions) {
  const page = await browser.newPage({ width: 1280, height: 800 });
  await page.beforeLoad(`(${installProbes.toString()})()`);
  await page.send('Performance.enable');
  await page.send('Network.enable');
  if (slowNetwork) {
    // 往返 150 毫秒、下行 1.6 Mbps
    await page.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
  }
  await page.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  await page.goto(url);
  await stepsReady(page);
  return page;
}

export async function stepsReady(page: Page) {
  const ready = await page.until(
    () => document.querySelector('.panel [role=status]')?.textContent?.startsWith('3,000 / 3,000'),
    [],
    Boolean,
    30_000,
  );
  if (!ready) throw new Error(`步骤没有加载出来：${page.problems.join('\n')}`);
  await page.settle();
}

const reset = (page: Page) =>
  page.run(() => {
    __probes.tasks.length = 0;
    __probes.events.length = 0;
  });

const mainThread = (page: Page) =>
  page.run(() => ({
    长任务个数: __probes.tasks.length,
    最长一个: Math.max(0, ...__probes.tasks),
    阻塞合计: __probes.tasks.reduce((sum, duration) => sum + duration - 50, 0),
  }));

/** 每次交互的总时长和三段，各取中位数。算法和页面上的读数相同，见 src/app/readings.ts */
async function interactions(page: Page): Promise<Numbers> {
  const all = await page.run(() => {
    const parts: number[][] = [];
    for (const entry of __probes.events) {
      if (!entry.interactionId) continue;
      const painted = entry.startTime + entry.duration;
      const same = __probes.events.filter(
        (other) => Math.abs(other.startTime + other.duration - painted) <= 8,
      );
      const start = Math.min(...same.map((other) => other.processingStart));
      const end = Math.max(...same.map((other) => other.processingEnd));
      parts.push([
        entry.duration,
        start - entry.startTime,
        end - start,
        Math.max(0, painted - end),
      ]);
    }
    return parts;
  });
  const middle = (index: number) => median(all.map((parts) => parts[index]!));
  return { 交互: middle(0), 等待: middle(1), 处理: middle(2), 呈现: middle(3) };
}

export const buttonAt = (page: Page, name: string) =>
  page.run((name: string) => {
    const button = [...document.querySelectorAll('button')].find((item) =>
      item.textContent?.includes(name),
    )!;
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, name);

export async function startup(page: Page): Promise<Numbers> {
  return page.run(() => {
    const [paint] = performance.getEntriesByName('first-contentful-paint');
    const scripts = performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.endsWith('.js')) as PerformanceResourceTiming[];
    return {
      '脚本 KB': scripts.reduce((sum, entry) => sum + entry.transferSize, 0) / 1024,
      首次绘制: paint?.startTime ?? 0,
      最大内容绘制: __probes.lcp,
    };
  });
}

/** 主线程累计忙了多少毫秒 */
async function busyTime(page: Page) {
  const { metrics } = await page.send<{ metrics: { name: string; value: number }[] }>(
    'Performance.getMetrics',
  );
  return metrics.find((metric) => metric.name === 'TaskDuration')!.value * 1000;
}

/** 让助手回答一段，筛选框里留着关键词 */
export async function stream(page: Page, word = 'travel'): Promise<Numbers> {
  await page.run(() => document.querySelector('input')!.focus());
  if (word !== '') await page.type(word);
  await page.settle();
  await reset(page);
  const busy = await busyTime(page);
  const started = performance.now();
  await page.click(await buttonAt(page, '模拟一段回答'));
  // 回答期间每 400 毫秒点一次标题。标题没有处理函数，量到的全是等主线程的时间
  for (let index = 0; index < 12; index += 1) {
    await new Promise((done) => setTimeout(done, 400));
    await page.move({ x: 60, y: 35 });
    await page.down({ x: 60, y: 35 });
    await page.up({ x: 60, y: 35 });
  }
  await page.until(
    () =>
      [...document.querySelectorAll('button')].some((item) => item.textContent === '模拟一段回答'),
    [],
    Boolean,
    180_000,
  );
  const elapsed = performance.now() - started;
  const { 交互: click } = await interactions(page);
  return {
    ...(await mainThread(page)),
    '主线程忙 %': (((await busyTime(page)) - busy) / elapsed) * 100,
    点击到下一帧: click!,
    '回答用时（秒）': elapsed / 1000,
  };
}

export async function typing(page: Page): Promise<Numbers> {
  await reset(page);
  await page.run(() => document.querySelector('input')!.focus());
  for (const key of 'travel') {
    await page.press(key);
    await new Promise((done) => setTimeout(done, 300));
  }
  return { ...(await interactions(page)), 最长一个: (await mainThread(page)).最长一个 };
}

/** 筛选一次，看缓存的文字占多少内存 */
export async function searchMemory(page: Page): Promise<Numbers> {
  const before = await heapMegabytes(page);
  await typing(page);
  return { '筛选前 MB': before, '筛选后 MB': await heapMegabytes(page) };
}

/** 点「导出记录」到看见结果。hover 是点之前指针在按钮上停多久 */
async function exportOnce(page: Page, hover: number) {
  const at = await buttonAt(page, '导出记录');
  if (hover > 0) {
    await page.move(at);
    await new Promise((done) => setTimeout(done, hover));
  }
  return page.run(
    () =>
      new Promise<number>((done) => {
        const button = [...document.querySelectorAll('button')].find(
          (item) => item.textContent === '导出记录',
        )!;
        const started = performance.now();
        const observer = new MutationObserver(() => {
          if (!document.querySelector('header [role=status]')?.textContent?.startsWith('已生成'))
            return;
          observer.disconnect();
          done(performance.now() - started);
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        button.click();
      }),
  );
}

export async function exporting(page: Page): Promise<Numbers> {
  const url = await page.run(() => location.href);
  const direct = await exportOnce(page, 0);
  await page.goto(url);
  await stepsReady(page);
  return { 直接点: direct, '停留 300 毫秒再点': await exportOnce(page, 300) };
}

export async function heapMegabytes(page: Page) {
  await page.send('HeapProfiler.collectGarbage', {}, 60_000);
  const { usedSize } = await page.send<{ usedSize: number }>('Runtime.getHeapUsage');
  return usedSize / 1024 / 1024;
}

/** 依次打开 times 个不同的运行，最后回到第一个 */
export async function visitRuns(page: Page, times: number) {
  for (const index of [...Array.from({ length: times }, (_, turn) => turn + 1), 0]) {
    await page.run((index: number) => {
      const select = document.querySelector('select')!;
      // 绕过 React 记的旧值，change 事件才会被当成用户的操作
      Reflect.set(HTMLSelectElement.prototype, 'value', select.options[index]!.value, select);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, index);
    await page.settle();
    await stepsReady(page);
  }
}

export async function memory(page: Page): Promise<Numbers> {
  const before = await heapMegabytes(page);
  await visitRuns(page, 10);
  const after = await heapMegabytes(page);
  return { '打开时 MB': before, '看过 10 次运行后 MB': after };
}
