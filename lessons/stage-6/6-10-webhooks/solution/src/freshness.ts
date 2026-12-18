// #region freshness
export function isFresh(timestamp: unknown, nowSeconds: number): boolean {
  if (
    typeof timestamp !== 'string' ||
    timestamp.length < 1 ||
    timestamp.length > 12 ||
    /[^0-9]/.test(timestamp)
  )
    return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= 300;
}
// #endregion freshness
