// TODO 第二步：只认三段数字，不写前导零，其余返回 null
export function parseVersion(value: unknown): number[] | null {
  return String(value).split('.').map(Number);
}

/** a 新于 b 得正数，旧于 b 得负数，相同得 0 */
// TODO 第二步：逐段按数字比较
export function compareVersions(a: string, b: string): number {
  return Number.parseFloat(a) - Number.parseFloat(b);
}
