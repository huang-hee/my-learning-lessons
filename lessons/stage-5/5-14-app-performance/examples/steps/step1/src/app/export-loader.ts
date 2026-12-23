// region types
export type Loader<T> = {
  /** 提前开始下载。失败了不用管，真正要用时会再试 */
  preload: () => void;
  load: () => Promise<T>;
};
// endregion types

// region loader
/** 同时要几次都只下载一次；下载失败不留着，下次重新来 */
export function createLoader<T>(download: () => Promise<T>): Loader<T> {
  let loading: Promise<T> | undefined;

  function load(): Promise<T> {
    loading ??= download().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    return loading;
  }

  return { load, preload: () => void load().catch(() => {}) };
}
// endregion loader

// region export
export const exportLoader = createLoader(() => import('../run/export-report.tsx'));
// endregion export
