// region imports
import type { Source } from './report.ts';
// endregion imports

// region capture
/** 没有人接住的错误，浏览器会在 window 上派发事件。返回取消监听的函数 */
export function attachCapture(report: (error: unknown, source: Source) => void): () => void {
  void report;
  return () => {};
}
// endregion capture
