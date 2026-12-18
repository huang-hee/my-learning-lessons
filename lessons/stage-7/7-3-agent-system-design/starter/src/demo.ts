import { citations, documents, request, traces, usage } from './fixtures.ts';
import { costMicroyuan, prepareDraft, summarize } from './index.ts';
import type { Route } from './contract.ts';

console.log('第 1 幕 · 差旅证据');
for (const [name, input] of [
  ['普通住宿', request],
  ['无权访问', { ...request, allowedKbIds: [] }],
  ['例外条款', { ...request, exception: true }],
  ['历史版本', { ...request, version: 1 }],
] as const) {
  const result = prepareDraft(input, documents, citations);
  console.log(
    name,
    result.status === 'draft'
      ? `${result.limitYuan} 元 · ${result.citation.kbId}/${result.citation.docId} v${result.citation.version} [${result.citation.start}, ${result.citation.end})`
      : result.reason,
  );
}

console.log('\n第 2 幕 · 课堂配对样本（2600 ms 截止）');
const routes: readonly Route[] = ['single', 'serial', 'parallel'];
for (const route of routes) {
  const { rawP95Ms, replyP95Ms, completeByDeadline, total } = summarize(traces, route, 2600);
  console.log(
    `${route}: 完整路径 p95=${rawP95Ms} ms，回复 p95=${replyP95Ms} ms，按时产出 ${completeByDeadline}/${total}`,
  );
}

console.log('\n第 3 幕 · 课堂模型价格（微元）');
console.log('单流程', costMicroyuan([usage.single], 2, 8));
console.log('双分支含汇总', costMicroyuan([usage.policy, usage.exception, usage.merge], 2, 8));
