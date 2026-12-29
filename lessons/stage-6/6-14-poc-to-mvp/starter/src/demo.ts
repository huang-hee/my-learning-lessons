import { plan as planA } from './case-a/plan.ts';
import { observations, sample } from './case-a/samples.ts';
import { kindText } from './case.ts';
import { passChance } from './chance.ts';
import type { ReviewRow } from './forms.ts';
import { decide, summarize } from './index.ts';
import { plan as planB } from './plan.ts';
import { decisionText, renderPlan } from './render.ts';

function show(title: string, rows: ReviewRow[], reviewAt = planA.reviewAt): void {
  const summary = summarize(planA, rows, reviewAt);
  const { usable, standardTotal, exceptionCoverage, failedHandoffs, criticalIds } = summary;
  const percent =
    standardTotal === 0 ? '无样本' : `${((100 * usable) / standardTotal).toFixed(1)}%`;
  const coverage = planA.exceptions.map(({ kind }) => exceptionCoverage[kind] ?? '没统计');
  console.log(title);
  console.log(`  普通件 ${usable}/${standardTotal}（${percent}），三类例外 ${coverage.join('/')}`);
  console.log(
    `  交接失败 ${failedHandoffs.join('、') || '无'}，严重事件 ${criticalIds.join('、') || '无'}`,
  );
  console.log(`  → ${decisionText[decide(planA, summary, reviewAt)]}`);
}

console.log('# 案例 A：回放合成记录');
show('第 1 幕｜刚好 18/20', observations(18, 20));
show('第 2 幕｜3 件全对', observations(3, 3));
show('第 3 幕｜少对一件', observations(17, 20));
show(
  '第 4 幕｜普通件达标，冲突的那件没有人接',
  observations(18, 20).map((row) => (row.id === 'E02' ? { ...row, outcome: 'incorrect' } : row)),
);
show(
  '第 5 幕｜一条重发的请求泄露了受限条文',
  observations(20, 20).map((row) => (row.id === 'X03' ? { ...row, critical: true } : row)),
);
show('第 6 幕｜收窗之后半小时发生泄露', [
  ...observations(20, 20),
  { ...sample, id: 'X06', receivedAt: '2026-07-24T18:30:00+08:00', critical: true },
]);
show('第 7 幕｜达标，但窗口还差一秒', observations(18, 20), '2026-07-24T17:59:59+08:00');

console.log('\n# 样本数：真实可用率不同的产品，有多大机会过 90% 这条线');
for (const total of [20, 30, 40, 60, 100]) {
  const chances = [0.8, 0.9, 0.95].map(
    (rate) => `真实 ${rate * 100}% → ${(100 * passChance(rate, total, 90)).toFixed(1)}%`,
  );
  console.log(`  ${total} 件：${chances.join('，')}`);
}

console.log(`\n${renderPlan('报修缺项核对', planB, kindText)}`);
