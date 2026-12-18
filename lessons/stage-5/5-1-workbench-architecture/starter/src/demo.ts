import { accepts, documentPath, ownerOf, restore } from './index.ts';
import type { Saved, View } from './index.ts';

const a: View = { account: 'lin', runId: 'run_a', visit: 1 };
const saved: Saved = { account: 'lin', runId: 'run_a', through: 8, entries: ['等待确认'] };
const b: View = { ...a, runId: 'run_b', visit: 2 };

if (!process.argv.includes('--record')) {
  console.log('第 1 幕　刷新与切换');
  for (const view of [a, b]) {
    const plan = restore(view, saved);
    console.log(view.runId, plan.rows.join('、') || '空列表', plan.events);
  }
  console.log('第 2 幕　迟到的响应');
  const again = { ...a, visit: 3 };
  console.log('第一次打开时发出的请求可写入吗？', accepts(again, a));
  console.log('第三次打开时发出的请求可写入吗？', accepts(again, { ...again }));
  console.log('第 3 幕　历史出处');
  console.log(documentPath({ kbId: 'travel', docId: 'expense-policy', version: 2 }));
  console.log();
}
console.log('# ADR 001　工作台在刷新和切换后如何恢复');
console.log();
console.log('**状态**　已选用');
console.log();
console.log('## 背景');
console.log();
console.log('用户会从任务列表打开详情，并从回答跳到原文。');
console.log();
console.log('## 决策');
console.log();
console.log('按事实指定来源，页面只保留投影。');
console.log();
for (const fact of ['selectedRun', 'status', 'evidence', 'expanded'] as const) {
  console.log(`- ${fact} → ${ownerOf(fact)}`);
}
console.log(`- 切换到另一任务时请求 ${restore(b, saved).events}`);
console.log(
  `- 历史出处读取 ${documentPath({ kbId: 'travel', docId: 'expense-policy', version: 2 })}`,
);
console.log();
console.log('## 备选');
console.log();
console.log('也可以完全不缓存，每次都从头重放。事件很少时，这能省下维护快照的成本。');
console.log();
console.log('## 代价');
console.log();
console.log('快照必须和游标一起更新，缺少快照就要重放。');
console.log('可以用刷新到时间线可见的耗时，比较两种恢复方案。');
console.log();
console.log('## 验收');
console.log();
console.log('换账号不复用旧记录，返回旧任务不接收上一次访问的响应。');
