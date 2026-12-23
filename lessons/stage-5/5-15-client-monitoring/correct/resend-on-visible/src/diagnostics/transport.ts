// 切走页面时没送到的先放一边，等页面切回来再放回队列
import { COLLECT, LIMIT, type Report } from './report.ts';

const INTERVAL_MS = 1000;
const RETRY_MS = 1200;
const REQUEST_MS = 3000;
/** 还没发完的 keepalive 请求，正文合计不能超过 64 KB。整个页面共用，留一点余量 */
const REST_BYTES = 60_000;

export type TransportState = {
  /** 还没被确认的，包括正在发的那一批 */
  pending: number;
  /** 一共丢了几条 */
  dropped: number;
  phase: 'idle' | 'sending' | 'retrying' | 'discarded';
};

export type TransportOptions = {
  send?: typeof fetch;
  onChange?: (state: TransportState) => void;
};

export type Transport = {
  push: (report: Report) => void;
  flush: () => Promise<void>;
  /** 页面被切走或者要关了，剩下的一次发完。没送到的留着，页面还在就接着发 */
  sendRest: () => void;
  dispose: () => void;
};

export function createTransport({ send = fetch, onChange }: TransportOptions = {}): Transport {
  let queue: Report[] = [];
  let batch: Report[] = [];
  /** 切走页面时发出去、还没确认的 */
  const leaving = new Set<Report[]>();
  /** 没送到的先放一边，切回来再说 */
  let missed: Report[] = [];
  let dropped = 0;
  /** 丢了、还没告诉接收端的条数 */
  let untold = 0;
  let attempts = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  let disposed = false;

  const pending = () => queue.length + batch.length + missed.length + [...leaving].flat().length;
  function notify(phase?: TransportState['phase']) {
    const now = active ? 'sending' : retry === undefined ? 'idle' : 'retrying';
    onChange?.({ pending: pending(), dropped, phase: phase ?? now });
  }

  function push(report: Report) {
    if (disposed) return;
    queue.push(report);
    if (pending() > LIMIT.queue) {
      // 先丢操作和指标，从最新的丢起。全是错误时下标是 -1，丢的正好是新来的这条
      lose(
        queue.splice(
          queue.findLastIndex(({ kind }) => kind !== 'error'),
          1,
        ),
      );
    }
    notify();
  }

  function lose(reports: Report[]) {
    dropped += reports.length;
    // 它自己带着的数字也没送到
    for (const report of reports) untold += 1 + (report.dropped ?? 0);
  }

  /** 丢了几条写在下一批的第一条上，重发时接收端按编号去重，不会算两遍 */
  function take(): Report[] {
    const [first, ...others] = queue.splice(0, LIMIT.batch);
    if (!first) return [];
    const sum = untold + (first.dropped ?? 0);
    untold = 0;
    return [sum > 0 ? { ...first, dropped: sum } : first, ...others];
  }

  /** 送到了、要重发，还是被拒收 */
  async function post(reports: Report[], signal?: AbortSignal) {
    try {
      const { ok, status } = await send(COLLECT, {
        method: 'POST',
        // 不带 Cookie，也不带来源页地址
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        // 页面关掉以后，已经发出的请求继续发完
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reports),
        signal,
      });
      if (ok) return 'accepted';
      return status === 429 || status >= 500 ? 'failed' : 'rejected';
    } catch {
      // 断网、超时，或者 64 KB 用完了
      return 'failed';
    }
  }

  async function flush() {
    // 明知断网就不试，留着等联网
    if (disposed || active || retry !== undefined || !navigator.onLine) return;
    if (batch.length === 0) batch = take();
    if (batch.length === 0) return;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), REQUEST_MS);
    active = controller;
    attempts += 1;
    notify();
    const result = await post(batch, controller.signal);
    clearTimeout(deadline);
    active = undefined;
    if (!disposed) finish(result);
  }

  function finish(result: 'accepted' | 'failed' | 'rejected') {
    if (result === 'failed' && attempts < 3) {
      const wait = RETRY_MS * 2 ** (attempts - 1);
      retry = setTimeout(() => {
        retry = undefined;
        void flush();
      }, wait);
      return notify();
    }
    if (result !== 'accepted') lose(batch);
    batch = [];
    attempts = 0;
    notify(result === 'accepted' ? 'idle' : 'discarded');
  }

  const bytesOf = (reports: Report[]) => new Blob([JSON.stringify(reports)]).size;

  function sendRest() {
    if (disposed) return;
    clearTimeout(retry);
    retry = undefined;
    // 正在发的那一批会自己发完；在等重发的，这次一起发
    if (!active) {
      queue.unshift(...batch);
      batch = [];
      attempts = 0;
    }
    const isError = ({ kind }: Report) => Number(kind === 'error');
    queue.sort((left, right) => isError(right) - isError(left));

    const flying = active ? [batch, ...leaving] : [...leaving];
    let room = REST_BYTES - flying.reduce((sum, reports) => sum + bytesOf(reports), 0);
    while (queue.length > 0) {
      const reports = take();
      room -= bytesOf(reports);
      if (room < 0) {
        // 装不下的放回去。页面没关，回来还能发
        queue.unshift(...reports);
        break;
      }
      leaving.add(reports);
      void post(reports, AbortSignal.timeout(REQUEST_MS)).then((result) => {
        leaving.delete(reports);
        if (disposed) return;
        if (result === 'failed') missed.push(...reports);
        if (document.visibilityState === 'visible') onVisible();
        if (result === 'rejected') lose(reports);
        notify();
      });
    }
    notify();
  }

  function onVisible() {
    if (document.visibilityState !== 'visible') return;
    queue.unshift(...missed);
    missed = [];
  }
  document.addEventListener('visibilitychange', onVisible);

  const interval = setInterval(() => void flush(), INTERVAL_MS);

  return {
    push,
    flush,
    sendRest,
    dispose() {
      disposed = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(retry);
      active?.abort();
      queue = [];
      batch = [];
    },
  };
}
