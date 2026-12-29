// region imports
import { describeError } from './describe-error.ts';
import type { ErrorInfo } from './report.ts';
// endregion imports

// region gate
/** 同一处错误多久合并一次 */
const WINDOW_MS = 10_000;

/**
 * 决定一个错误要不要报。第一次马上报；十秒内再来的先数着，到时间合成一条。
 * emit 的 count 是这一条代表几次
 */
export function createErrorGate<Detail>(
  emit: (info: ErrorInfo, detail: Detail, count: number) => void,
) {
  const reported = new WeakSet<object>();
  const open = new Map<string, { timer: ReturnType<typeof setTimeout>; settle: () => void }>();
  const waiting = new Map<string, { info: ErrorInfo; detail: Detail; count: number }>();

  function accept(error: unknown, detail: Detail, componentStack?: string) {
    // 同一个错误对象可能从几个地方报上来
    if (typeof error === 'object' && error !== null) {
      if (reported.has(error)) return;
      reported.add(error);
    }
    const info = describeError(error, componentStack);
    const { fingerprint } = info;
    if (open.has(fingerprint)) {
      const count = (waiting.get(fingerprint)?.count ?? 0) + 1;
      waiting.set(fingerprint, { info, detail, count });
      return;
    }
    const settle = () => {
      clearTimeout(open.get(fingerprint)?.timer);
      open.delete(fingerprint);
      const merged = waiting.get(fingerprint);
      waiting.delete(fingerprint);
      if (merged) emit(merged.info, merged.detail, merged.count);
    };
    open.set(fingerprint, { timer: setTimeout(settle, WINDOW_MS), settle });
    emit(info, detail, 1);
  }
  // endregion gate

  // region finish
  return {
    accept,
    /** 不等时间到，把数着的都报出去 */
    flush: () => [...open.values()].forEach(({ settle }) => settle()),
    dispose() {
      for (const { timer } of open.values()) clearTimeout(timer);
      open.clear();
      waiting.clear();
    },
  };
}
// endregion finish
