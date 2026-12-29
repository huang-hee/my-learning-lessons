// 12.1 示例：用三个函数给一份请求记录算账。
// pnpm lesson demo 12.1 运行参考答案；加 --mine 运行 workspace 里自己的代码。
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Module from '../solution/src/index.ts';
import { readRequests } from './requests.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { availability, p95, unitCost } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof Module;

const records = readRequests();
const targets = { availability: 0.999, p95Ms: 800 };
const journeys = [
  { id: 'knowledge-answer', name: '知识问答', budgetMicros: 50_000 },
  { id: 'approved-task', name: '受控执行', budgetMicros: 100_000 },
  { id: 'enterprise-webhook', name: '企业事件', budgetMicros: 30_000 },
] as const;

const percent = (ratio: number | null) =>
  ratio === null ? '无数据' : `${(ratio * 100).toFixed(2)}%`;
const ms = (value: number | null) => (value === null ? '无数据' : `${Math.round(value)} ms`);
const yuan = (micros: number | null) =>
  micros === null ? '无数据' : `¥${(micros / 1_000_000).toFixed(4)}`;
const verdict = (ok: boolean) => (ok ? '达标' : '没达标');

console.log(`第 1 幕：${records.length} 条请求记录，按结果数一数`);
for (const [outcome, group] of Object.entries(Object.groupBy(records, (r) => r.outcome))) {
  console.log(`  ${outcome.padEnd(17)}${String(group.length).padStart(3)} 条`);
}

console.log('\n第 2 幕：入口的两个目标');
const ratio = availability(records);
const slow = p95(records);
console.log(
  `  可用性 ${percent(ratio)}，目标 ≥ 99.9%：${verdict(ratio !== null && ratio >= targets.availability)}`,
);
console.log(`  P95 ${ms(slow)}，目标 ≤ 800 ms：${verdict(slow !== null && slow <= targets.p95Ms)}`);

console.log('\n第 3 幕：每条旅程做成一次花多少');
for (const { id, name, budgetMicros } of journeys) {
  const cost = unitCost(records, id);
  const each = cost.microsPerCompletion;
  console.log(
    `  ${name}：总支出 ${yuan(cost.totalMicros)}，做成 ${cost.completedRuns} 次，` +
      `每次 ${yuan(each)}，预算 ${yuan(budgetMicros)}：${verdict(each !== null && each <= budgetMicros)}`,
  );
}

console.log('\n第 4 幕：凌晨没有流量，三个函数收到空数组');
console.log(`  可用性 ${percent(availability([]))}，P95 ${ms(p95([]))}`);
console.log(`  知识问答每次 ${yuan(unitCost([], 'knowledge-answer').microsPerCompletion)}`);
