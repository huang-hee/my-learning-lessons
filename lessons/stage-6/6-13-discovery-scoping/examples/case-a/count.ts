// 案例 A：同一张登记表，分母换一换，结论就变了
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('./sample-a.tsv', import.meta.url), 'utf8');
const rows = text
  .trimEnd()
  .split('\n')
  .slice(1)
  .map((line) => line.split('\t'));

// #region count
const kinds = Map.groupBy(rows, ([, kind]) => kind);
console.log(`登记表最近 ${rows.length} 条`);
for (const [kind, items] of kinds) {
  console.log(`  ${kind} ${items.length}/${rows.length}：${items.map(([id]) => id).join('、')}`);
}

const clear = kinds.get('标准口径明确')?.length ?? 0;
const missing = kinds.get('缺入住日')?.length ?? 0;
console.log('「标准口径明确」占多少？');
console.log(`  分母是全部咨询：${clear}/${rows.length}`);
console.log(`  分母去掉缺入住日的：${clear}/${rows.length - missing}`);
console.log(`  分母只留答得出来的：${clear}/${clear}`);
// #endregion count
