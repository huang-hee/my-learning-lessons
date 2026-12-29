// #region version
/** 三段都是 0 到 999999999，不写前导零。认不出来时返回 null */
export function parseVersion(value: unknown): number[] | null {
  if (typeof value !== 'string') return null;
  if (!/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(value)) return null;
  return value.split('.').map(Number);
}

/** a 新于 b 得正数，旧于 b 得负数，相同得 0 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new RangeError(`版本号要写成三段数字：${left ? b : a}`);
  for (const [index, part] of left.entries()) {
    const difference = part - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
// #endregion version
