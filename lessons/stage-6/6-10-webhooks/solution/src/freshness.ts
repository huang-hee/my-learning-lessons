// #region freshness
const WINDOW_SECONDS = 300;

/** timestamp 是请求头里的 Unix 秒，nowMs 是本机的毫秒时间 */
export function isFresh(timestamp: unknown, nowMs: number): boolean {
  if (typeof timestamp !== 'string' || !/^[0-9]{1,12}$/.test(timestamp)) return false;
  return Math.abs(nowMs / 1000 - Number(timestamp)) <= WINDOW_SECONDS;
}
// #endregion freshness
