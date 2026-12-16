// 第 2 题：从 unknown 里取字段。

// region question
export function errorCode(error: unknown): unknown {
  return typeof error === 'object' && 'code' in error ? error.code : undefined; // ①
}
// endregion question
