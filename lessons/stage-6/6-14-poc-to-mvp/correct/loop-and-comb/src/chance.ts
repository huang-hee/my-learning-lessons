/** 从 total 件里挑出 usable 件，有多少种挑法 */
function ways(total: number, usable: number): number {
  let count = 1;
  for (let index = 1; index <= usable; index += 1) {
    count = (count * (total - usable + index)) / index;
  }
  return count;
}

export function passChance(trueRate: number, total: number, targetPercent: number): number {
  const least = Math.ceil((total * targetPercent) / 100);
  return Array.from({ length: total - least + 1 }, (_, index) => least + index)
    .map((usable) => ways(total, usable) * trueRate ** usable * (1 - trueRate) ** (total - usable))
    .reduce((sum, chance) => sum + chance, 0);
}
