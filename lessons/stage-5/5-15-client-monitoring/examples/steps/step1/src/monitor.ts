// #region imports
import { toReport } from './capture';
import { COLLECT, LIMIT, type Report } from './events';

export interface MonitorState {
  pending: number;
  dropped: number;
  phase: 'idle' | 'sending' | 'retrying' | 'discarded';
}

interface Options {
  request?: typeof fetch;
  onChange?: (state: MonitorState) => void;
}

const INTERVAL_MS = 1000;
const REQUEST_MS = 3000;
// #endregion imports

// #region monitor-state
export function createMonitor({ request = fetch, onChange }: Options = {}) {
  const pending: Report[] = [];
  let batch: Report[] = [];
  let dropped = 0;
  let active: { controller: AbortController; deadline: ReturnType<typeof setTimeout> } | undefined;
  let disposed = false;

  function notify(phase: MonitorState['phase']) {
    onChange?.({ pending: batch.length + pending.length, dropped, phase });
  }

  function record(name: string, details?: unknown) {
    if (disposed) return;
    const event = toReport(name, details);
    if (!event) return;
    if (pending.length + batch.length < LIMIT.queue) pending.push(event);
    else dropped += 1;
    notify(active ? 'sending' : 'idle');
  }
  // #endregion monitor-state

  // #region send
  async function flush() {
    if (disposed || active) return;
    if (!batch.length) batch = pending.splice(0, LIMIT.batch);
    if (!batch.length) return;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), REQUEST_MS);
    active = { controller, deadline };
    notify('sending');

    let accepted = false;
    try {
      const response = await request(COLLECT, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
        signal: controller.signal,
      });
      accepted = response.ok;
    } catch {
      // 网络错误与拒收暂时都按失败处理。
    } finally {
      clearTimeout(deadline);
      active = undefined;
    }
    if (disposed) return;
    finish(accepted);
  }
  // #endregion send

  // #region retry
  function finish(accepted: boolean) {
    if (!accepted) dropped += batch.length;
    batch = [];
    notify(accepted ? 'idle' : 'discarded');
  }
  // #endregion retry

  // #region dispose
  const interval = setInterval(() => void flush(), INTERVAL_MS);

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(interval);
    if (active) {
      clearTimeout(active.deadline);
      active.controller.abort();
    }
    batch = [];
    pending.length = 0;
  }

  return { record, flush, dispose };
}
// #endregion dispose
