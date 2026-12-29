const PART = /^(0|[1-9][0-9]{0,8})$/;

export function parseVersion(value: unknown): number[] | null {
  const parts = typeof value === 'string' ? value.split('.') : [];
  return parts.length === 3 && parts.every((part) => PART.test(part)) ? parts.map(Number) : null;
}

/** 三段都是数字时，按数值排序的 localeCompare 就是版本顺序 */
export function compareVersions(a: string, b: string): number {
  if (!parseVersion(a) || !parseVersion(b)) throw new RangeError('版本号要写成三段数字');
  return a.localeCompare(b, 'en', { numeric: true });
}
