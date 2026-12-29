import { scenarios } from './assessment.ts';
import { conflicts, evidence } from './evidence.ts';
import { measure, type Ratio } from './measure.ts';
import { renderAssessment, renderEvidence, renderScope } from './render.ts';
import { scope } from './scope.ts';
import { exportWindow, loadTickets } from './tickets.ts';

function percent({ count, of }: Ratio): string {
  return of === 0 ? `${count}/${of}` : `${count}/${of}（${((100 * count) / of).toFixed(1)}%）`;
}

const tickets = loadTickets();
const { excluded, duplicates, followUp, followUpMinutes } = measure(tickets, exportWindow);

console.log('# 工单导出');
console.log(
  `导出 ${tickets.length} 行，窗口 ${exportWindow.from}（含）到 ${exportWindow.to}（不含）`,
);
console.log(
  `排除：窗口外 ${excluded.outOfWindow.join('、') || '无'}；测试 ${excluded.tests.join('、') || '无'}`,
);
console.log(`重复报修 ${percent(duplicates)}`);
console.log(`需要补问 ${percent(followUp)}`);
console.log(
  `补问用时中位数 ${followUpMinutes.median === null ? '算不出来' : `${followUpMinutes.median} 分钟`}，按 ${followUpMinutes.counted} 张算，${followUpMinutes.missing} 张没登记\n`,
);
console.log(renderEvidence(evidence, conflicts));
console.log(renderAssessment(scenarios));
console.log(renderScope(scope));
