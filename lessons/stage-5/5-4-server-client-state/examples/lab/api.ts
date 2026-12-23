/** 实验页的数据源：每次请求等一会再返回，并把开始和结束记到页面上 */
const startedAt = performance.now();
let lines: readonly string[] = [];
const listeners = new Set<() => void>();

function log(text: string) {
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
  lines = [...lines, `${seconds} 秒 · ${text}`];
  // Suspense 会在渲染期间发请求，等这次渲染结束再通知页面
  queueMicrotask(() => listeners.forEach((listener) => listener()));
}

export const requestLog = {
  read: () => lines,
  subscribe(this: void, listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

async function respond<T>(
  label: string,
  data: T,
  signal: AbortSignal,
  { ms = 800, fail = false } = {},
): Promise<T> {
  log(`开始 ${label}`);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      log(`取消 ${label}`);
      reject(signal.reason as Error);
    });
  });
  log(`${fail ? '失败' : '完成'} ${label}`);
  if (fail) throw new Error('暂时不可用');
  return data;
}

export interface Page {
  rows: string[];
  next: number | null;
}

let attempts = 0;
export const labApi = {
  me: (signal: AbortSignal) => respond('当前用户', { id: 'reviewer', name: '林晓' }, signal),
  policy: (id: string, signal: AbortSignal) => respond(`制度 ${id}`, `制度 ${id} 第 2 版`, signal),
  sessions: (account: string, signal: AbortSignal) =>
    respond(`${account} 的会话`, ['差旅住宿上限核对', '成都差旅通知草稿'], signal),
  page: (page: number, signal: AbortSignal) =>
    respond<Page>(
      `第 ${page} 页`,
      { rows: [1, 2, 3].map((n) => `会话 ${page}-${n}`), next: page < 3 ? page + 1 : null },
      signal,
    ),
  search: (keyword: string, signal: AbortSignal) =>
    respond(`搜索「${keyword}」`, `「${keyword}」的结果`, signal),
  async unstable(signal: AbortSignal) {
    const attempt = ++attempts;
    await respond('不稳定的接口', null, signal, { ms: 200, fail: attempt < 3 });
    return `第 ${attempt} 次才成功`;
  },
};
