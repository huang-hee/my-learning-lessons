import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, vi } from 'vitest';
import { bundle } from '../dev/build.ts';
import type * as AppModule from '../solution/src/app/App.tsx';
import type * as LoaderModule from '../solution/src/app/export-loader.ts';
import type * as ScreenModule from '../solution/src/app/RunScreen.tsx';
import type { Message } from '../solution/src/gateway/fake-gateway.ts';
import type { ToolSpan } from '../solution/src/projection/model.ts';
import type * as CacheModule from '../solution/src/projection/run-cache.ts';
import type * as StoreModule from '../solution/src/projection/run-store.ts';
import type * as SearchModule from '../solution/src/run/step-search.ts';
import type * as PanelModule from '../solution/src/run/TimelinePanel.tsx';
import type * as LogModule from '../solution/src/ui/render-log.ts';
import { delta, events, finished, step } from './samples.ts';
import { check, requirement as declare, unmet } from './support.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = <T,>(file: string) => import(join(target, 'src', file)) as Promise<T>;
const requirement = (name: string, run: () => void | Promise<void>) => declare(name, target, run);

const { createLoader } = await load<typeof LoaderModule>('app/export-loader.ts');
const { createRunStore } = await load<typeof StoreModule>('projection/run-store.ts');
const { createRunCache } = await load<typeof CacheModule>('projection/run-cache.ts');
const { RunScreen } = await load<typeof ScreenModule>('app/RunScreen.tsx');
const { TimelinePanel } = await load<typeof PanelModule>('run/TimelinePanel.tsx');
const { searchSteps } = await load<typeof SearchModule>('run/step-search.ts');
const { renderLog } = await load<typeof LogModule>('ui/render-log.ts');

const LOADER = 'src/app/export-loader.ts';
const STORE = 'src/projection/run-store.ts';
const SCREEN = 'src/app/RunScreen.tsx 和 src/session/SessionView.tsx';
const PANEL = 'src/run/TimelinePanel.tsx';
const SEARCH = 'src/run/step-search.ts';
const CACHE = 'src/projection/run-cache.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 等一个可能永远不结束的 Promise */
async function settled<T>(promise: Promise<T>): Promise<{ value: T } | { error: unknown } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), 3000);
  });
  const outcome = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  const result = await Promise.race([outcome, late]);
  clearTimeout(timer);
  return result;
}

// ---- 第 1 步：加载 ----

requirement('首屏文件里没有导出功能的代码，点「导出记录」时才下载', async () => {
  const { chunks } = await bundle(target);
  const heavy = (id: string) =>
    id.startsWith('react-dom/cjs/react-dom-server') || id === 'src/run/export-report.tsx';
  const where = chunks
    .filter((chunk) => chunk.modules.some((module) => heavy(module.id)))
    .map((chunk) => (chunk.initial ? '首屏文件' : '用到才下载的文件'));
  check(
    [...new Set(where)],
    ['用到才下载的文件'],
    '构建后看导出功能（含 react-dom/server）在哪里',
    LOADER,
  );

  let downloads = 0;
  const report = join(target, 'src', 'run', 'export-report.tsx');
  vi.resetModules();
  vi.doMock(report, () => {
    downloads += 1;
    return { exportReport: () => '<html></html>' };
  });
  try {
    const { App } = await load<typeof AppModule>('app/App.tsx');
    render(<App createGateway={() => ({ connect: () => () => {}, reply: () => () => {} })} />);
    await vi.dynamicImportSettled();
    check(downloads, 0, '打开页面，还没碰「导出记录」，数一数下载了几次', LOADER);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '导出记录' }));
      await vi.dynamicImportSettled();
    });
    check(downloads, 1, '点一次「导出记录」，数一数下载了几次', LOADER);
  } finally {
    vi.doUnmock(report);
    vi.resetModules();
  }
});

requirement('提前下载只下一次，失败后再点能重新下载', async () => {
  let calls = 0;
  const once = createLoader(() => Promise.resolve(`第 ${(calls += 1)} 份`));
  once.preload();
  once.preload();
  once.preload();
  check(calls, 1, '指针移入按钮三次，数一数下载了几次', LOADER);
  check(await settled(once.load()), { value: '第 1 份' }, '随后点击，拿到的是哪一份', LOADER);
  await settled(once.load());
  check(calls, 1, '移入三次再点两次，数一数下载了几次', LOADER);

  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    let tries = 0;
    const flaky = createLoader(() => {
      tries += 1;
      return tries < 3 ? Promise.reject(new Error('网络断开')) : Promise.resolve('导出功能');
    });
    flaky.preload();
    // 等足够的轮次，让没有人处理的拒绝报出来
    await new Promise((done) => setTimeout(done, 20));
    check(unhandled.length, 0, '提前下载失败，数一数没有人处理的 Promise 拒绝', LOADER);
    const failed = await settled(flaky.load());
    check(
      failed !== null && 'error' in failed,
      true,
      '点击时又失败，load 是否告诉了调用方',
      LOADER,
    );
    check(await settled(flaky.load()), { value: '导出功能' }, '网络恢复后再点一次', LOADER);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

// ---- 第 2 步：流式 ----

function watchStore() {
  const store = createRunStore('run_t');
  let updates = 0;
  store.subscribe(() => {
    updates += 1;
  });
  const text = () => store.getSnapshot().reply?.text ?? '';
  return { store, text, updates: () => updates };
}

requirement('一帧内收到再多批事件，页面也只更新一次，一条都不少', async () => {
  vi.useFakeTimers();
  const { store, text, updates } = watchStore();
  const pieces = Array.from({ length: 40 }, (_, index) => delta(index + 2, `${index},`));
  store.push(events(1));
  for (const piece of pieces.slice(0, 20)) {
    store.push([piece]);
    await Promise.resolve();
  }
  await vi.advanceTimersByTimeAsync(100);
  if (updates() === 0) unmet('一帧内来了 21 批事件，等 100 毫秒', '页面更新过', '没有更新', STORE);
  // 先更新一次、把剩下的攒到帧末，也算合并了
  if (updates() > 2) {
    unmet('一帧内来了 21 批事件，数页面更新了几次', '1 次', `${updates()} 次`, STORE);
  }
  let caused = 0;
  for (const piece of pieces.slice(20)) {
    store.push([piece]);
    const told = updates();
    const seen = store.getSnapshot();
    store.getSnapshot();
    if (updates() !== told || store.getSnapshot() !== seen) caused += 1;
  }
  check(caused, 0, '又来了 20 批，每批之后读两次快照，数读取引起了几次更新', STORE);
  await vi.advanceTimersByTimeAsync(100);
  check(
    text(),
    pieces.map((piece) => piece.data.delta).join(''),
    '两批共 40 个片段，读取拼好的回答',
    STORE,
  );

  const before = updates();
  for (let index = 0; index < 100; index += 1) {
    store.push([delta(42 + index, '字')]);
    await vi.advanceTimersByTimeAsync(4);
  }
  const during = updates() - before;
  if (during < 4) {
    unmet('连续 400 毫秒、每 4 毫秒来一片', '一边来一边更新', `只更新了 ${during} 次`, STORE);
  }
  if (during > 60) {
    unmet('连续 400 毫秒、每 4 毫秒来一片', '每帧最多更新一次', `更新了 ${during} 次`, STORE);
  }
});

requirement('页面在后台时，收到的事件也会更新到页面', async () => {
  vi.useFakeTimers();
  // 后台标签页：排好的动画帧一直不来
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { store, updates } = watchStore();
  store.push(events(1));
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(2000);
  check(store.getSnapshot().run.status, 'running', '事件到了之后切到后台，两秒后的状态', STORE);
  store.push(finished(2));
  await vi.advanceTimersByTimeAsync(2000);
  check(store.getSnapshot().run.status, 'completed', '在后台时任务完成，两秒后的状态', STORE);
  if (updates() === 0) unmet('在后台收到事件', '通知页面', '没有通知', STORE);
  visibility.mockReturnValue('visible');
});

requirement('回答变长时，只有正在生成的那张卡片重新渲染', async () => {
  vi.useFakeTimers();
  const store = createRunStore('run_t');
  const history: Message[] = Array.from({ length: 30 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? 'user' : 'agent',
    text: `第 ${index} 条`,
  }));
  const page = render(<RunScreen store={store} history={history} />);
  const push = (batch: Parameters<typeof store.push>[0]) =>
    act(async () => {
      store.push(batch);
      await vi.advanceTimersByTimeAsync(250);
    });
  await push([...events(1), ...step(2, 'call_1'), ...step(4, 'call_2'), delta(6, '开头')]);
  check(
    document.querySelectorAll('[data-step]').length,
    2,
    '收到两个工具步骤，数步骤列表的行',
    SCREEN,
  );

  const others = () => renderLog.total('message:') - renderLog.count('message:answer');
  renderLog.reset();
  for (let index = 0; index < 5; index += 1) await push([delta(7 + index, `，第 ${index} 片`)]);
  const card = document.querySelector('[data-message="answer"]')?.textContent ?? '';
  check(
    card.includes('开头，第 0 片，第 1 片，第 2 片，第 3 片，第 4 片'),
    true,
    '回答又来了 5 片，正在生成的卡片是否显示完整',
    SCREEN,
  );
  check(others(), 0, '回答又来了 5 片，数历史消息卡片渲染了几次', SCREEN);
  check(renderLog.count('timeline'), 0, '回答又来了 5 片，数步骤面板渲染了几次', SCREEN);

  const edited = history.map((message) => ({ ...message, text: `${message.text}（已编辑）` }));
  page.rerender(<RunScreen store={store} history={edited} />);
  check(
    document.querySelector('[data-message^="m"]')?.textContent?.includes('（已编辑）'),
    true,
    '历史消息换成了新内容，看得见的卡片是否显示新内容',
    'src/session/SessionView.tsx',
  );

  await push(step(12, 'call_3'));
  check(
    document.querySelectorAll('[data-step]').length,
    3,
    '又来了一个工具步骤，数步骤列表的行',
    SCREEN,
  );
});

// ---- 第 3 步：交互 ----

type Sample = { step: ToolSpan; conversions: () => number };

/** 一个步骤，记下它的结果被转换过几次文字 */
function sample(id: string, text: string | null, name = 'search_docs'): Sample {
  let count = 0;
  const result = text === null ? null : { text };
  if (result) {
    Object.defineProperty(result, 'toJSON', {
      value: () => {
        count += 1;
        return { text };
      },
    });
  }
  return {
    conversions: () => count,
    step: {
      callId: id,
      name,
      arguments: { query: `查询 ${id}` },
      rawArguments: null,
      status: result ? 'completed' : 'requested',
      result,
      error: null,
      startedAtMs: 0,
      endedAtMs: result ? 10 : null,
      approvals: [],
    },
  };
}

const typeQuery = (text: string) =>
  fireEvent.change(screen.getByRole('searchbox', { name: '筛选步骤' }), {
    target: { value: text },
  });
const shownSteps = () =>
  [...document.querySelectorAll<HTMLElement>('[data-step]')].map((row) => row.dataset['step']);

/** 立刻做一次垃圾回收。Node 默认不提供这个函数，要打开开关再取 */
function collectGarbage() {
  setFlagsFromString('--expose-gc');
  (runInNewContext('gc') as () => void)();
}

/** 等列表变成期望的样子。用防抖的写法要等计时器 */
async function waitForSteps(expected: string[], what: string, where: string) {
  for (let turn = 0; turn < 100 && shownSteps().join() !== expected.join(); turn += 1) {
    await act(() => new Promise((done) => setTimeout(done, 20)));
  }
  check(shownSteps(), expected, what, where);
}

requirement('在筛选框打字，先显示出这个字，再更新步骤列表', async () => {
  const steps = [
    sample('a', '住宿上限 650 元'),
    sample('b', '机票舱位', 'book_flight'),
    sample('c', 'Hotel Rate'),
  ];
  const commits: { typed: string; rows: number }[] = [];
  render(
    <Profiler
      id="panel"
      onRender={() => {
        commits.push({
          typed: document.querySelector('input')?.value ?? '',
          rows: shownSteps().length,
        });
      }}
    >
      <TimelinePanel steps={steps.map((item) => item.step)} />
    </Profiler>,
  );
  typeQuery('住宿');
  await waitForSteps(['a'], '筛选「住宿」，看列出的步骤', PANEL);
  const first = commits.find((commit) => commit.typed === '住宿');
  check(first?.rows, 3, '筛选框第一次显示出「住宿」时，列表还是原来的几行', PANEL);
  typeQuery('HOTEL');
  await waitForSteps(['c'], '筛选「HOTEL」，看列出的步骤（不分大小写）', PANEL);
  typeQuery('book_');
  await waitForSteps(['b'], '筛选工具名称「book_」，看列出的步骤', SEARCH);
  typeQuery('查询 a');
  await waitForSteps(['a'], '筛选参数里的「查询 a」，看列出的步骤', SEARCH);
  typeQuery('');
  await waitForSteps(['a', 'b', 'c'], '清空筛选框，看列出的步骤', PANEL);
});

requirement('每个步骤只转换一次文字，有了结果又能搜到，没人用的步骤能被回收', async () => {
  const done = [sample('a', '住宿上限 650 元'), sample('b', '机票舱位')];
  const waiting = sample('c', null);
  const list = (...items: Sample[]) => items.map((item) => item.step);
  const page = render(<TimelinePanel steps={list(...done, waiting)} />);
  typeQuery('住');
  await waitForSteps(['a'], '筛选「住」，看列出的步骤', SEARCH);
  typeQuery('舱位');
  await waitForSteps(['b'], '改成「舱位」，看列出的步骤', SEARCH);
  // 工具返回了：同一个 callId 换成新对象，其余步骤还是原来的对象
  const finishedStep = sample('c', '经济舱位 1200 元');
  page.rerender(<TimelinePanel steps={list(...done, finishedStep)} />);
  await waitForSteps(['b', 'c'], '第三个步骤返回了含「舱位」的结果，看列出的步骤', SEARCH);
  typeQuery('650');
  await waitForSteps(['a'], '改成「650」，看列出的步骤', SEARCH);
  const most = Math.max(...[...done, finishedStep].map((item) => item.conversions()));
  if (most > 1) {
    unmet(
      '换了三次关键词、多了一个结果，数同一步转换了几次文字',
      '最多 1 次',
      `${most} 次`,
      SEARCH,
    );
  }

  // 搜一遍 50 个步骤，然后不再用它们
  const gone = (() => {
    const steps = Array.from({ length: 50 }, (_, index) => sample(`old_${index}`, '旧').step);
    searchSteps(steps, '旧');
    return steps.map((item) => new WeakRef(item));
  })();
  searchSteps([sample('new', '新').step], '新');
  await new Promise((done) => setTimeout(done, 0));
  collectGarbage();
  check(
    gone.filter((step) => step.deref() !== undefined).length,
    0,
    '搜过 50 个步骤后换到别的运行，做一次垃圾回收，数还留在内存里的旧步骤',
    SEARCH,
  );
});

// ---- 第 4 步：内存 ----

function fakeService() {
  const calls: { runId: string; afterSeq: number; closed: number }[] = [];
  const connect: CacheModule.Connect = (runId, afterSeq, onEvents) => {
    const call = { runId, afterSeq, closed: 0 };
    calls.push(call);
    const all = [...events(1), ...step(2, 'call_1')].map((event) => ({ ...event, run_id: runId }));
    onEvents(all.filter((event) => event.seq > afterSeq));
    return () => {
      call.closed += 1;
    };
  };
  return { calls, connect, alive: () => calls.filter((call) => call.closed === 0).length };
}

requirement('关掉面板后断开连接、不留计时器，再打开从断开的地方接着读', () => {
  vi.useFakeTimers();
  const service = fakeService();
  const cache = createRunCache(service.connect, 3);
  const closeFirst = cache.retain('run_a');
  const closeSecond = cache.retain('run_a');
  check(service.calls.length, 1, '两个面板看同一次运行，数连接', CACHE);
  closeFirst();
  closeFirst();
  check(service.alive(), 1, '关掉其中一个（清理函数被调用了两次），数还连着的', CACHE);
  closeSecond();
  check(service.alive(), 0, '两个都关掉，数还连着的', CACHE);
  check(vi.getTimerCount(), 0, '两个都关掉，数还排着的计时器和动画帧', CACHE);
  const close = cache.retain('run_a');
  check(service.calls.at(-1)?.afterSeq, 3, '已经收到 3 号，再打开时从几号之后读', CACHE);
  close();
  check(service.alive(), 0, '再关掉，数还连着的', CACHE);
});

requirement('看过很多运行以后只留最近 limit 份，正在看的一直留着', async () => {
  vi.useFakeTimers();
  const service = fakeService();
  const cache = createRunCache(service.connect, 3);
  // 页面切换时的顺序：渲染时先取新的一份，提交后放掉旧的，再开始看新的
  let shown = cache.get('run_0');
  let close = cache.retain('run_0');
  const show = async (runId: string) => {
    shown = cache.get(runId);
    close();
    close = cache.retain(runId);
    await vi.advanceTimersByTimeAsync(300);
  };
  cache.retain('run_open');
  for (let index = 1; index <= 20; index += 1) await show(`run_${index}`);
  if (cache.size() > 5) {
    unmet(
      '两次运行开着，另外看过 20 次运行，数留着几份',
      '开着的 2 份，加上最近的 3 份',
      `${cache.size()} 份`,
      CACHE,
    );
  }
  const loaded = (runId: string) => cache.get(runId).getSnapshot().run.lastSeq === 3;
  check(loaded('run_open'), true, '一直开着的那一份还在不在', CACHE);
  check(loaded('run_19'), true, '上一个看过的 run_19 还在不在', CACHE);
  check(loaded('run_5'), false, '很久以前看过的 run_5 还在不在', CACHE);

  // 留着的几份挨个切回去：页面拿到的那一份必须就是在接收事件的那一份
  for (const runId of ['run_18', 'run_19', 'run_20', 'run_18']) {
    await show(runId);
    check(
      shown.getSnapshot().run.lastSeq,
      3,
      `切回 ${runId}，页面手里的那一份应用到了几号事件`,
      CACHE,
    );
    check(shown === cache.get(runId), true, `切回 ${runId}，页面手里的是不是缓存里的那一份`, CACHE);
  }

  // 上限由外面传进来；get 会在渲染时调用，React 可能丢掉这次渲染，不能趁机删东西
  const small = createRunCache(service.connect, 1);
  for (let index = 1; index <= 6; index += 1) small.retain(`run_${index}`)();
  await vi.advanceTimersByTimeAsync(300);
  check(small.size(), 1, '上限是 1，看过又关掉 6 次运行，数留着几份', CACHE);
  small.get('run_7');
  small.get('run_8');
  check(
    small.get('run_6').getSnapshot().run.lastSeq,
    3,
    '接着只取了两份新的、还没开始看，刚才留着的那一份还在不在',
    CACHE,
  );
});
