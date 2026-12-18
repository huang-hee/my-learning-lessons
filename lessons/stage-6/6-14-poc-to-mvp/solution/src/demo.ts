import { decide, summarize, type ReviewRow } from './index.ts';
import { exceptionKinds, plan } from './plan.ts';
import { observations, reviewAt } from './samples.ts';

const decisions = {
  stop: '暂停，恢复原人工流程',
  hold: '保留 POC，等待补证',
  iterate: '修正后重测',
  pilot: '可申请限定 MVP 试点',
};

function show(title: string, rows: ReviewRow[], at = reviewAt): void {
  const summary = summarize(plan, rows);
  const { usable, standardTotal, exceptionCoverage, failedHandoffs, criticalIds } = summary;
  const percent =
    standardTotal === 0 ? '无样本' : `${((100 * usable) / standardTotal).toFixed(1)}%`;
  const coverage = exceptionKinds.map((kind) => exceptionCoverage[kind]).join('/');
  console.log(title);
  console.log(`普通件 ${usable}/${standardTotal}（${percent}），未知/冲突/无权限 ${coverage}`);
  console.log(
    `交接失败 ${failedHandoffs.join(',') || '无'}，严重事件 ${criticalIds.join(',') || '无'}`,
  );
  console.log(decisions[decide(plan, summary, at)]);
}

console.log('差旅核对验证计划 · 合成记录');
show('第 1 幕｜卡线 18/20', observations(18, 20));
show('第 2 幕｜全对也可能证据不足', observations(3, 3));
show('第 3 幕｜少对一单', observations(17, 20));
show(
  '第 4 幕｜普通件过线，冲突样本未转人工',
  observations(18, 20).map((row) => (row.id === 'E02' ? { ...row, outcome: 'incorrect' } : row)),
);
show(
  '第 5 幕｜范围外重试出现严重事件',
  observations(20, 20).map((row) => (row.id === 'X03' ? { ...row, critical: true } : row)),
);
show('第 6 幕｜结果达标但窗口还没结束', observations(18, 20), '2026-04-10T17:59:59+08:00');
