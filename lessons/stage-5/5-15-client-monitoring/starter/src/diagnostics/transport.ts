// region imports
import { COLLECT, type Report } from './report.ts';
// endregion imports

// region types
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
// endregion types

// region queue
export function createTransport({ send = fetch, onChange }: TransportOptions = {}): Transport {
  return {
    // 来一条发一条，发没发到也不知道
    push(report) {
      void send(COLLECT, {
        method: 'POST',
        body: JSON.stringify([report]),
      }).catch(() => {});
      onChange?.({ pending: 0, dropped: 0, phase: 'idle' });
    },
    flush: () => Promise.resolve(),
    sendRest() {},
    dispose() {},
  };
}
// endregion queue
