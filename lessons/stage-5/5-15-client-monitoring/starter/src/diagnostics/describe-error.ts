// region imports
import type { ErrorInfo } from './report.ts';
// endregion imports

// region describe
export function describeError(error: unknown, componentStack = ''): ErrorInfo {
  void componentStack;
  return {
    type: 'Error',
    message: String(error),
    frames: [],
    fingerprint: '00000000',
  };
}
// endregion describe
