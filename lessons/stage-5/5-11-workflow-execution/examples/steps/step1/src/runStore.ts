import {
  ApiError,
  cancelRun,
  fetchLatest,
  fetchRun,
  fetchRuns,
  openEvents,
  publishVersion,
  retryRun,
  startRun,
  type Version,
} from './api.ts';
import { titleIn, toCanvas, type Canvas } from './flow.ts';
import { runLabels, statusLabels } from './labels.ts';
import { applyEvent } from './shared/apply.ts';
import { isEnded, type Run, type RunEvent, type RunStatus } from './shared/contract.ts';
import { createStore } from './store.ts';

// #region run-state
export type RunState = {
  /** 画布上是第几版定义，0 表示还没有取到 */
  version: number;
  canvas: Canvas;
  /** 正在看的运行。没有选运行时是 null */
  run: Run | null;
  /** 事件的连接是不是通的 */
  live: boolean;
  /** 这个流程的所有运行，新的在前 */
  runs: Run[];
  /** 选中的步骤 */
  selected: string | null;
  /** 读屏软件要读出来的话，也显示在画布下面 */
  message: string;
  /** 发布没有通过的原因 */
  problems: readonly string[];
};
// #endregion run-state

function reasonOf(error: unknown): string {
  return error instanceof ApiError ? error.message : '连不上服务端，请稍后再试';
}

// #region say
/** 一个事件要不要读出来。开始执行的不读，几个步骤同时开始会读个没完 */
function say(event: RunEvent, { nodes }: Canvas): string | undefined {
  switch (event.type) {
    case 'run.completed':
    case 'run.failed':
    case 'run.cancelled':
      return `这次运行${runLabels[event.type.slice(4) as RunStatus]}`;
    case 'node.completed':
      if (event.data.reused) return undefined;
      return `${titleIn(nodes, event.data.node_id)}：${statusLabels.completed.text}`;
    case 'node.failed':
      return `${titleIn(nodes, event.data.node_id)}：${statusLabels.failed.text}，${event.data.error.message}`;
    default:
      return undefined;
  }
}
// #endregion say

export const runStore = createStore<RunState>(() => ({
  version: 0,
  canvas: { nodes: [], edges: [] },
  run: null,
  live: true,
  runs: [],
  selected: null,
  message: '',
  problems: [],
}));
const { getState: get, setState: set } = runStore;

function showVersion({ version, graph }: Version): Partial<RunState> {
  if (version === get().version) return {};
  return { version, canvas: toCanvas(graph), selected: null };
}

async function refreshRuns() {
  const runs = await fetchRuns().catch(() => undefined);
  if (runs) set({ runs });
}

// #region receive
/** 收到一个事件 */
function receive(event: RunEvent) {
  const { run, canvas, message } = get();
  if (!run || event.run_id !== run.id) return;
  if (event.seq <= run.last_seq) return; // 重连以后可能又发来一遍
  if (event.seq > run.last_seq + 1) {
    void openRun(run.id); // 中间缺了几个，算不下去，重新取快照
    return;
  }
  const next = applyEvent(run, event);
  set({ run: next, message: say(event, canvas) ?? message });
  if (!isEnded(next)) return;
  // 第 4 步：后面不会再有事件了，断开
  void refreshRuns();
}
// #endregion receive

/** 接着快照往后收 */
function connect({ id, last_seq }: Run) {
  // 第 4 步：留下断开用的函数，结束了、换了运行就断开；断线时改 live，浏览器放弃了就重新打开这次运行
  openEvents(id, last_seq, { onMessage: receive });
}

/** 看一次运行 */
export async function openRun(id: string) {
  // 第 4 步：先断开上一次运行；快照晚到了就不要；用这次运行绑定的那一版定义；
  // 连不上时过一会儿再试，又连上了就清掉提示、刷新运行记录
  try {
    const run = await fetchRun(id);
    const version = await fetchLatest();
    set({ ...showVersion(version), run });
    if (!isEnded(run)) connect(run);
  } catch (error) {
    set({ message: reasonOf(error) });
  }
}

/** 看最新的一版定义，不看哪一次运行 */
export async function openLatest() {
  try {
    set({ ...showVersion(await fetchLatest()), run: null });
  } catch (error) {
    set({ message: reasonOf(error) });
  }
}

// #region address
/** 地址栏里记着在看哪一次运行，刷新、后退、发给别人都还是它 */
export function openFromAddress() {
  const id = new URLSearchParams(location.search).get('run');
  set({ message: '' }); // 上一次运行的话不留着
  void refreshRuns();
  return id ? openRun(id) : openLatest();
}

export function goTo(id: string | null) {
  history.pushState(null, '', id ? `?run=${encodeURIComponent(id)}` : location.pathname);
  return openFromAddress();
}
// #endregion address

/** 做一件事，做不成就说明原因 */
async function attempt(action: () => Promise<unknown>) {
  try {
    set({ problems: [] });
    await action();
  } catch (error) {
    const problems = error instanceof ApiError ? error.problems : [];
    set({ message: reasonOf(error), problems });
  }
}

/** 总是用最新发布的那一版，和画布上正画着哪一版没有关系 */
export const start = (input: { city: string; amount: number }) =>
  attempt(async () => {
    const { version } = await fetchLatest();
    await goTo((await startRun(version, input)).id);
  });

export const cancel = () => attempt(() => cancelRun(get().run!.id));

export const retry = () => attempt(async () => goTo((await retryRun(get().run!.id)).id));

export const publish = (text: string) =>
  attempt(async () => {
    const { version } = await publishVersion(text);
    await goTo(null);
    set({ message: `已发布第 ${version} 版` });
  });

export const select = (selected: string | null) => set({ selected });
