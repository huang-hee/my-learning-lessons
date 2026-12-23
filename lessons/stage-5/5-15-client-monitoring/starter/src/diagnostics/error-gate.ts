// region imports
import { describeError } from './describe-error.ts';
import type { ErrorInfo } from './report.ts';
// endregion imports

// region gate
/** 决定一个错误要不要报。emit 的 count 是这一条代表几次 */
export function createErrorGate<Detail>(
  emit: (info: ErrorInfo, detail: Detail, count: number) => void,
) {
  return {
    accept: (error: unknown, detail: Detail, componentStack?: string) =>
      emit(describeError(error, componentStack), detail, 1),
    /** 不等时间到，把数着的都报出去 */
    flush() {},
    dispose() {},
  };
}
// endregion gate
