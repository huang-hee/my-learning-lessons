/** 没有文档时，先数一数每列有哪些写法。node examples/profile.ts */
import { legacyRows } from '../legacy/data.ts';

// #region shape
/** 把值换成形状：一个数字写成 9，一个字母写成 A，连着的汉字写成 X */
function shape(value: string): string {
  if (value === '') return '（空）';
  return value
    .replace(/[０-９]/g, '９')
    .replace(/\d/g, '9')
    .replace(/[A-Za-z]/g, 'A')
    .replace(/\p{Script=Han}+/gu, 'X');
}
// #endregion shape

// #region count
const COLUMNS = ['XH', 'CSMC', 'ZJ', 'JE', 'SXRQ', 'SFRQ', 'WHR', 'BZ'];
const rows = legacyRows().map((line) => line.split('|'));

for (const [index, name] of COLUMNS.entries()) {
  if (name === 'BZ') continue;
  const values = rows.map((fields) => fields[index] ?? '');
  const groups = Map.groupBy(values, shape);
  const shapes = [...groups].sort((a, b) => b[1].length - a[1].length);
  console.log(`${name}：${new Set(values).size} 种值`);
  for (const [form, samples] of shapes) {
    console.log(`  ${String(samples.length).padStart(3)} 行  ${form}  如 ${samples[0]}`);
  }
}
// #endregion count
