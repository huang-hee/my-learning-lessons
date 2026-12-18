import { readFileSync } from 'node:fs';

const assessment = new URL('../assessment.tsv', import.meta.url);
const [header = '', ...rows] = readFileSync(assessment, 'utf8').trimEnd().split(/\r?\n/);
const columns = header.replace(/^\uFEFF/u, '').split('\t');

console.log('差旅调研｜课堂模拟样本');
if (rows.length === 0) console.log('从访谈开始，再填写场景评估表。');

for (const row of rows) {
  const cells = row.split('\t');
  const { 场景, 任务, 拟交付, 价值, 难度, 样本, 安排, 人工责任, 边界和交接, 跟进责任, 复查时间 } =
    Object.fromEntries(columns.map((column, index) => [column, cells[index]]));
  console.log(`${场景} ${任务}｜价值 ${价值}，难度 ${难度}｜${样本} → ${安排}`);
  if (安排 === '首轮验证') {
    console.log(`  交付 ${拟交付}｜人工 ${人工责任}`);
    console.log(`  边界 ${边界和交接}`);
  }
  console.log(`  跟进 ${跟进责任}｜复查 ${复查时间}`);
}
