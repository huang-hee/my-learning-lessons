// #region chance
/**
 * 真实可用率是 trueRate（0～1）的产品，抽 total 件，
 * 其中可用的比例达到 targetPercent（如 90）的机会有多大，返回 0～1。
 * total 在几百件以内才准：上千件时 trueRate 的 total 次方小到存不下，会变成 0。
 */
export function passChance(trueRate: number, total: number, targetPercent: number): number {
  if (trueRate === 0) return targetPercent > 0 ? 0 : 1;
  let chance = 0;
  // 从「全部可用」开始，每次少一件，由上一项推出下一项，不用算很大的阶乘
  let exactly = trueRate ** total;
  for (let usable = total; usable >= 0 && usable * 100 >= total * targetPercent; usable -= 1) {
    chance += exactly;
    exactly *= (usable / (total - usable + 1)) * ((1 - trueRate) / trueRate);
  }
  return chance;
}
// #endregion chance
