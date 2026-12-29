/** 几种「看起来能用」的转换，拿脏数据试一遍。node examples/values.ts */

// 固定成东八区，在哪台电脑上运行，下面的日期都一样
process.env.TZ = 'Asia/Shanghai';

// #region amounts
console.log('金额');
for (const raw of ['650.00', '650元', '６５０', '1,050.00', '', '512.30']) {
  const minor = Number(raw) * 100;
  console.log(`  ${JSON.stringify(raw).padEnd(12)} Number(raw) * 100 = ${minor}`);
}
console.log('  parseFloat("1,050.00") =', parseFloat('1,050.00'));
// #endregion amounts

// #region dates
console.log('日期');
for (const raw of ['2025-07-01', '2025/7/1', '2025-02-31', '2025/2/31']) {
  const date = new Date(raw);
  const text = Number.isNaN(date.getTime()) ? 'Invalid Date' : date.toISOString();
  console.log(`  new Date(${JSON.stringify(raw)}).toISOString() = ${text}`);
}
// #endregion dates
