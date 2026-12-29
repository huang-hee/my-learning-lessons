import {
  ApiError,
  cancelRun,
  fetchLatest,
  fetchRun,
  fetchRuns,
  fetchVersion,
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

// #region session
/** 浏览器放弃重连以后，隔多少毫秒自己再试 */
const RECONNECT_AFTER = 1000;
/** 断开现在的连接 */
let disconnect = () => {};
/** 第几次打开。取回来的东西晚到了，已经换了别的运行，就不要了 */
let ticket = 0;
// #endregion session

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
  disconnect(); // 后面不会再有了。不断开，浏览器会一直重连
  void refreshRuns();
}
// #endregion receive

// #region connect
/** 接着快照往后收 */
function connect({ id, last_seq }: Run) {
  let timer = 0;
  const close = openEvents(id, last_seq, {
    onMessage: receive,
    onOpen: () => set({ live: true }),
    onLost: (again) => {
      set({ live: false });
      // 浏览器放弃了，就自己过一会儿从快照重新来
      if (!again) timer = window.setTimeout(() => void openRun(id), RECONNECT_AFTER);
    },
  });
  disconnect = () => {
    close();
    clearTimeout(timer);
    disconnect = () => {};
  };
}
// #endregion connect

// #region open-run
/** 看一次运行：先取快照，再取它绑定的那一版定义，然后接着收事件 */
export async function openRun(id: string) {
  disconnect();
  const mine = ++ticket;
  try {
    const run = await fetchRun(id);
    const version = await fetchVersion(run.workflow_version);
    if (mine !== ticket) return;
    if (!get().live) {
      set({ message: '' }); // 又连上了，连不上时的话不留着
      void refreshRuns(); // 断开的时候，运行记录可能变了
    }
    set({ ...showVersion(version), run, live: true });
    if (!isEnded(run)) connect(run);
  } catch (error) {
    if (mine !== ticket) return;
    set({ message: reasonOf(error) });
    // 服务端没有这次运行就算了；连不上、正在重启的话过一会儿再试
    if (error instanceof ApiError && error.status === 404) {
      void refreshRuns(); // 服务重启过的话，记着的运行也都没了
      return void openLatest();
    }
    const timer = window.setTimeout(() => void openRun(id), RECONNECT_AFTER);
    set({ live: false });
    disconnect = () => clearTimeout(timer);
  }
}

/** 看最新的一版定义，不看哪一次运行 */
export async function openLatest() {
  disconnect();
  const mine = ++ticket;
  try {
    const latest = await fetchLatest();
    if (mine === ticket) set({ ...showVersion(latest), run: null, live: true });
  } catch (error) {
    if (mine === ticket) set({ message: reasonOf(error) });
  }
}
// #endregion open-run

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
