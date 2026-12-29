// 同一条问三次结果不一样怎么计；两位复核人判得不一样怎么看
import { readFileSync } from 'node:fs';

const rows = readFileSync(new URL('./reviews.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [id = '', runs = '', first = '', second = ''] = line.split('\t');
    return { id, runs, first, second };
  });

// #region runs
/** runs 是三次运行的结果，1 是对，0 是错，如 101 */
const usableWhen = {
  只要对过一次就算: (runs: string) => runs.includes('1'),
  三次里对两次才算: (runs: string) => runs.replaceAll('0', '').length >= 2,
  三次都对才算: (runs: string) => !runs.includes('0'),
};
for (const [rule, usable] of Object.entries(usableWhen)) {
  const count = rows.filter((row) => usable(row.runs)).length;
  console.log(`${rule}：${count}/${rows.length}`);
}
// #endregion runs

// #region agreement
const share = (count: number) => count / rows.length;
const same = share(rows.filter((row) => row.first === row.second).length);
const firstUsable = share(rows.filter((row) => row.first === '可用').length);
const secondUsable = share(rows.filter((row) => row.second === '可用').length);
/** 两个人都不看内容、只按各自的习惯比例乱填，也会碰巧一致这么多 */
const byLuck = firstUsable * secondUsable + (1 - firstUsable) * (1 - secondUsable);
const kappa = (same - byLuck) / (1 - byLuck);
// #endregion agreement

const differ = rows.filter((row) => row.first !== row.second).map((row) => row.id);
console.log(`两人一致 ${(100 * same).toFixed(0)}%，不一致的：${differ.join('、')}`);
console.log(`碰巧也会一致 ${(100 * byLuck).toFixed(0)}%，扣掉之后的一致程度 ${kappa.toFixed(2)}`);
