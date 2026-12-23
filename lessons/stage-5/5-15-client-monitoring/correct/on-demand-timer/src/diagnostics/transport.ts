// 每条记着自己的状态，有东西要发才排计时器，用 throw 统一处理失败
import { COLLECT, LIMIT, type Report } from './report.ts';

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

type Item = { report: Report; state: 'waiting' | 'sending' | 'leaving'; failures: number };

class Rejected extends Error {}

export function createTransport({ send = fetch, onChange }: TransportOptions = {}): Transport {
  let items: Item[] = [];
  let dropped = 0;
  let untold = 0;
  let waitUntil = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new AbortController();

  const some = (state: Item['state']) => items.filter((item) => item.state === state);
  const tell = (phase?: TransportState['phase']) =>
    onChange?.({
      pending: items.length,
      dropped,
      phase: phase ?? (some('sending').length > 0 ? 'sending' : waitUntil ? 'retrying' : 'idle'),
    });

  function remove(gone: Item[], lost: boolean) {
    items = items.filter((item) => !gone.includes(item));
    if (!lost) return;
    dropped += gone.length;
    untold += gone.reduce((sum, { report }) => sum + 1 + (report.dropped ?? 0), 0);
  }

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || items.length === 0) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        void flush();
      },
      Math.max(1000, waitUntil - Date.now()),
    );
  }

  function mark(group: Item[], state: Item['state']) {
    for (const item of group) item.state = state;
    const [first] = group;
    if (first && untold > 0) {
      first.report = { ...first.report, dropped: untold + (first.report.dropped ?? 0) };
      untold = 0;
    }
  }

  const bodyOf = (group: Item[]) => JSON.stringify(group.map(({ report }) => report));
  async function post(group: Item[]) {
    const { ok, status } = await send(COLLECT, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: bodyOf(group),
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5000), late.signal]),
    });
    if (ok) return;
    throw status === 429 || status >= 500 ? new Error('稍后再试') : new Rejected('不收');
  }
  let late = new AbortController();

  async function flush(): Promise<void> {
    if (stopped || some('sending').length > 0 || Date.now() < waitUntil) return;
    if (!navigator.onLine) return schedule();
    waitUntil = 0;
    const waiting = some('waiting');
    // 重发时还是上次那几条
    const again = waiting.filter((item) => item.failures > 0);
    const group = (again.length > 0 ? again : waiting).slice(0, LIMIT.batch);
    if (group.length === 0) return schedule();
    mark(group, 'sending');
    tell();
    late = new AbortController();
    const deadline = setTimeout(() => late.abort(), 3000);
    try {
      await post(group);
      remove(group, false);
    } catch (error) {
      const failures = group[0]!.failures + 1;
      for (const item of group) Object.assign(item, { state: 'waiting', failures });
      if (error instanceof Rejected || failures === 3) remove(group, true);
      else waitUntil = Date.now() + 1200 * failures;
    }
    clearTimeout(deadline);
    if (stopped) return;
    tell();
    schedule();
  }

  return {
    push(report) {
      if (stopped) return;
      items.push({ report, state: 'waiting', failures: 0 });
      if (items.length > LIMIT.queue) {
        const last = items.findLast(
          (item) => item.state === 'waiting' && item.report.kind !== 'error',
        );
        remove([last ?? items.at(-1)!], true);
      }
      tell();
      if (timer === undefined && some('sending').length === 0) schedule();
    },
    flush,
    sendRest() {
      const rest = [
        ...some('waiting').filter(({ report }) => report.kind === 'error'),
        ...some('waiting').filter(({ report }) => report.kind !== 'error'),
      ];
      let bytes = [...some('sending'), ...some('leaving')].reduce(
        (sum, item) => sum + new Blob([bodyOf([item])]).size,
        0,
      );
      while (rest.length > 0) {
        const group = rest.splice(0, LIMIT.batch);
        bytes += new Blob([bodyOf(group)]).size;
        if (bytes > 60_000) break;
        mark(group, 'leaving');
        post(group)
          .then(
            () => remove(group, false),
            () => mark(group, 'waiting'),
          )
          .then(
            () => {
              if (stopped) return;
              tell();
              if (timer === undefined) schedule();
            },
            () => {},
          );
      }
      tell();
    },
    dispose() {
      stopped = true;
      clearTimeout(timer);
      stop.abort();
    },
  };
}
