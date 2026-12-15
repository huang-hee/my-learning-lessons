/** 统一的时间格式：UTC 的 ISO 8601 字符串，如 2025-01-01T08:00:00.000Z。 */
export function now(): string {
  return new Date().toISOString();
}
