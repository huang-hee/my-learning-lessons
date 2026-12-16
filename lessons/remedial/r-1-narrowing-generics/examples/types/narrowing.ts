// 收窄：typeof null 也是 'object'，in 之前要先排除 null。
// 运行：node examples/inspect.ts examples/types/narrowing.ts

// region unknown-error
export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined;
  }
  return undefined;
}

export function errorCodeFixed(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const withCode = error; // 看类型
    return typeof withCode.code === 'string' ? withCode.code : undefined;
  }
  return undefined;
}
// endregion unknown-error
