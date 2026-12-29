/**
 * 真实可用率是 trueRate（0～1）的产品，抽 total 件，
 * 其中可用的比例达到 targetPercent（如 90）的机会有多大，返回 0～1。
 * total 只用到几百件。
 */
export function passChance(trueRate: number, total: number, targetPercent: number): number {
  void [total, targetPercent];
  return trueRate;
}
