// 1.1 示例页：pnpm lesson demo 1.1 打开。@target 指向被运行的代码（参考答案或 workspace 里自己的代码）
import { predictions } from '@target/predictions.ts';
import { runInChunks } from '@target/runInChunks.ts';
// 执行顺序用课程里的原版代码，和判题一致
import * as snippets from '../../solution/src/snippets.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- 动画和输入：观察主线程有没有空 ----------

/** 每渲染一帧记一次时间。小球每帧往前挪一步，画面不更新它就停住 */
const frames: number[] = [];
let ballX = 0;
function onFrame(time: number) {
  frames.push(time);
  if (frames.length > 2000) frames.splice(0, 1000);
  ballX = (ballX + 3) % Math.max(1, $('ball').parentElement!.clientWidth - 20);
  $('ball').style.transform = `translateX(${ballX}px)`;
  requestAnimationFrame(onFrame);
}
requestAnimationFrame(onFrame);

/** 按键从发生到处理之间隔了多久：主线程被占着时，事件只能排队 */
let inputDelays: number[] = [];
$('typing').addEventListener('keydown', (event) => {
  inputDelays.push(performance.now() - event.timeStamp);
});

/** 一项计算：一段纯 CPU 的循环。启动时校准次数，让每项大约 0.2 毫秒 */
let loops = 20_000;
function heavy(seed: number): number {
  let x = seed;
  for (let i = 0; i < loops; i += 1) x = (x * 1103515245 + 12345) % 2147483648;
  return x;
}
const calibrateStart = performance.now();
for (let i = 0; i < 50; i += 1) heavy(i);
loops = Math.max(1000, Math.round((loops * 0.2) / ((performance.now() - calibrateStart) / 50)));

/** 一共约 1.5 秒的计算 */
const items = Array.from({ length: 7500 }, (_, index) => index);

// ---------- ① 切开和不切开 ----------

const buttons = ['run-sync', 'run-micro', 'run-chunks'].map((id) => $<HTMLButtonElement>(id));
const cancel = $<HTMLButtonElement>('cancel');
const progress = $<HTMLProgressElement>('progress');
let controller: AbortController | null = null;

function showStats(rows: [string, string][]) {
  $('stats').replaceChildren(...rows.flatMap(([term, value]) => [el('dt', term), el('dd', value)]));
}

async function measure(label: string, run: () => Promise<string>) {
  buttons.forEach((button) => (button.disabled = true));
  progress.value = 0;
  showStats([['状态', `${label}：计算中……`]]);
  // 等一帧再开始，让上面的「计算中」先显示出来
  await new Promise((resolve) => requestAnimationFrame(resolve));
  inputDelays = [];
  const firstFrame = frames.length;
  const start = performance.now();
  let status: string;
  try {
    status = await run();
  } catch (error) {
    status = error instanceof Error ? `已取消（${error.message}）` : '已取消';
  }
  const elapsed = performance.now() - start;
  // 计算期间的按键还排在队列里：等它们处理完再统计
  await new Promise((resolve) => setTimeout(resolve, 50));
  // 计算期间的每一帧，加上开始和结束两个时刻，找出最长的间隔
  const times = [start, ...frames.slice(firstFrame).filter((time) => time <= start + elapsed)];
  times.push(start + elapsed);
  const longest = Math.max(...times.slice(1).map((time, index) => time - times[index]!));
  showStats([
    ['状态', `${label}：${status}`],
    ['用时', `${elapsed.toFixed(0)} 毫秒`],
    ['期间画了几帧', `${times.length - 2} 帧`],
    ['最长多久没画新的一帧', `${longest.toFixed(0)} 毫秒`],
    [
      '按键最长等了多久才处理',
      inputDelays.length === 0 ? '计算期间没有按键' : `${Math.max(...inputDelays).toFixed(0)} 毫秒`,
    ],
  ]);
  buttons.forEach((button) => (button.disabled = false));
}

$('run-sync').addEventListener('click', () => {
  void measure('一次算完', () => {
    for (const item of items) heavy(item);
    progress.value = 1;
    return Promise.resolve('完成');
  });
});

$('run-micro').addEventListener('click', () => {
  void measure('用 await Promise.resolve() 分段', async () => {
    let sliceStart = performance.now();
    for (const [index, item] of items.entries()) {
      heavy(item);
      if (performance.now() - sliceStart >= 10) {
        progress.value = index / items.length;
        await Promise.resolve(); // 错误写法：只排了一个微任务，浏览器拿不到机会渲染
        sliceStart = performance.now();
      }
    }
    progress.value = 1;
    return '完成';
  });
});

$('run-chunks').addEventListener('click', () => {
  controller = new AbortController();
  cancel.disabled = false;
  void measure('runInChunks 切开', async () => {
    try {
      await runInChunks(
        items,
        (item, index) => {
          if (index % 100 === 0) progress.value = index / items.length;
          return heavy(item);
        },
        { budgetMs: 10, signal: controller!.signal },
      );
      progress.value = 1;
      return '完成';
    } finally {
      cancel.disabled = true;
    }
  });
});

cancel.addEventListener('click', () => controller?.abort(new Error('点了取消')));

// ---------- ② 浏览器里的执行顺序 ----------

type SnippetName = keyof typeof predictions;
const names: SnippetName[] = ['snippet1', 'snippet2', 'snippet3', 'snippet4'];

$('run-snippets').addEventListener('click', () => {
  void (async () => {
    const rows: HTMLElement[] = [];
    for (const [index, name] of names.entries()) {
      const printed: string[] = [];
      snippets[name]((text) => printed.push(text));
      await new Promise((resolve) => setTimeout(resolve, 100));
      const predicted = predictions[name];
      const same = JSON.stringify(predicted) === JSON.stringify(printed);
      rows.push(
        el('tr', '', '', [
          el('td', `第 ${index + 1} 段`),
          el('td', printed.join(' → ')),
          el('td', predicted.join(' → ') || '（还没填）'),
          el('td', same ? '一致' : '不一致', same ? 'good' : 'bad'),
        ]),
      );
    }
    $('order').replaceChildren(table(['', '浏览器里实际的顺序', '你的预测', ''], rows));
  })();
});

$('run-raf').addEventListener('click', () => {
  void (async () => {
    const count = { raf: 0, timeout: 0 };
    for (let round = 0; round < 40; round += 1) {
      // 每轮从一个随机的时刻开始，离下一帧的远近各不相同
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20));
      const first = await new Promise<'raf' | 'timeout'>((resolve) => {
        setTimeout(() => resolve('timeout'), 0);
        requestAnimationFrame(() => resolve('raf'));
      });
      count[first] += 1;
      await new Promise((resolve) => setTimeout(resolve, 40)); // 等另一个回调也执行完
    }
    $('order').replaceChildren(
      table(
        ['同时排下 requestAnimationFrame 和 setTimeout(0)', '次数'],
        [
          el('tr', '', '', [el('td', 'requestAnimationFrame 先执行'), el('td', String(count.raf))]),
          el('tr', '', '', [el('td', 'setTimeout 先执行'), el('td', String(count.timeout))]),
        ],
      ),
    );
  })();
});

// ---------- ③ 三种让出方式 ----------

const channel = new MessageChannel();
const nativeYield = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  ?.yield;
const ways: [string, (() => Promise<unknown>) | null][] = [
  ['await Promise.resolve()（微任务，不算让出）', () => Promise.resolve()],
  ['setTimeout(0)', () => new Promise((resolve) => setTimeout(resolve, 0))],
  [
    'MessageChannel',
    () =>
      new Promise((resolve) => {
        channel.port1.onmessage = resolve;
        channel.port2.postMessage(null);
      }),
  ],
  ['scheduler.yield()', nativeYield ? () => nativeYield.call(globalThis.scheduler) : null],
];

$('run-yield').addEventListener('click', () => {
  void (async () => {
    const button = $<HTMLButtonElement>('run-yield');
    button.disabled = true;
    const rows: HTMLElement[] = [];
    for (const [label, yieldOnce] of ways) {
      if (yieldOnce === null) {
        rows.push(el('tr', '', '', [el('td', label), el('td', '这个浏览器不支持', 'bad')]));
        continue;
      }
      $('yield').replaceChildren(el('p', `正在测：${label}……`, 'muted'));
      await new Promise((resolve) => setTimeout(resolve, 100));
      const firstFrame = frames.length;
      const start = performance.now();
      let yields = 0;
      while (performance.now() - start < 1000) {
        const sliceStart = performance.now();
        while (performance.now() - sliceStart < 5); // 连续计算 5 毫秒
        await yieldOnce();
        yields += 1;
      }
      const end = performance.now();
      const times = [start, ...frames.slice(firstFrame).filter((time) => time <= end), end];
      const longest = Math.max(...times.slice(1).map((time, index) => time - times[index]!));
      rows.push(
        el('tr', '', '', [
          el('td', label),
          el('td', `让出 ${yields} 次`),
          el('td', `画了 ${times.length - 2} 帧`),
          el('td', `最长 ${longest.toFixed(0)} 毫秒没画新的一帧`),
        ]),
      );
    }
    $('yield').replaceChildren(table(['方式', '', '1 秒里', ''], rows));
    button.disabled = false;
  })();
});

// ---------- 小工具 ----------

function el(tag: string, text: string, className = '', children: HTMLElement[] = []) {
  const node = document.createElement(tag);
  if (text !== '') node.textContent = text;
  if (className !== '') node.className = className;
  node.append(...children);
  return node;
}

function table(headers: string[], rows: HTMLElement[]) {
  return el('table', '', '', [
    el('thead', '', '', [
      el(
        'tr',
        '',
        '',
        headers.map((header) => el('th', header)),
      ),
    ]),
    el('tbody', '', '', rows),
  ]);
}
