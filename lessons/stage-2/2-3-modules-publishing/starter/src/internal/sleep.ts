/** 等 ms 毫秒。只给包内部用，不对外公开 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
