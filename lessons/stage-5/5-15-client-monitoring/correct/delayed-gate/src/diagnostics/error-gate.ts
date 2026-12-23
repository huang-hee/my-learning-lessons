import { describeError } from './describe-error.ts';
import type { ErrorInfo } from './report.ts';

type Pending<Detail> = {
  info: ErrorInfo;
  detail: Detail;
  count: number;
  timer: ReturnType<typeof setTimeout>;
};

export function createErrorGate<Detail>(
  emit: (info: ErrorInfo, detail: Detail, count: number) => void,
) {
  const seen = new WeakSet<object>();
  const pending = new Map<string, Pending<Detail>>();

  function release(fingerprint: string) {
    const item = pending.get(fingerprint);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(fingerprint);
    emit(item.info, item.detail, item.count);
  }

  return {
    accept(error: unknown, detail: Detail, componentStack?: string) {
      if (error instanceof Object) {
        if (seen.has(error)) return;
        seen.add(error);
      }
      const info = describeError(error, componentStack);
      const same = pending.get(info.fingerprint);
      if (same) {
        same.count += 1;
        return;
      }
      const timer = setTimeout(() => release(info.fingerprint), 1000);
      pending.set(info.fingerprint, { info, detail, count: 1, timer });
    },
    flush() {
      for (const fingerprint of [...pending.keys()]) release(fingerprint);
    },
    dispose() {
      for (const { timer } of pending.values()) clearTimeout(timer);
      pending.clear();
    },
  };
}
