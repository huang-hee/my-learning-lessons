import * as exportReport from '../run/export-report.tsx';

// region types
export type Loader<T> = {
  /** 提前开始下载。失败了不用管，真正要用时会再试 */
  preload: () => void;
  load: () => Promise<T>;
};
// endregion types

// region loader
export function createLoader<T>(download: () => Promise<T>): Loader<T> {
  return { load: download, preload: () => {} };
}
// endregion loader

// region export
export const exportLoader = createLoader(() => Promise.resolve(exportReport));
// endregion export
