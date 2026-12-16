// 把一大批计算切成小段执行，每段之间让出主线程，让浏览器有机会渲染和响应输入。

// region options
export interface ChunkOptions {
  /** 每段最多连续执行多少毫秒，到了就让出主线程 */
  budgetMs: number;
  /** 取消：不再处理剩下的项，返回的 Promise 以 signal.reason 拒绝 */
  signal?: AbortSignal;
}
// endregion options

// region starter
/**
 * 对每一项调用 work，按原顺序返回结果。
 * 起始版本：一口气同步算完，中间不让出，也不理会 signal。按课文「动手写」把它改成分段执行。
 */
export function runInChunks<T, R>(
  items: readonly T[],
  work: (item: T, index: number) => R,
  options: ChunkOptions,
): Promise<R[]> {
  void options;
  return Promise.resolve(items.map((item, index) => work(item, index)));
}
// endregion starter
