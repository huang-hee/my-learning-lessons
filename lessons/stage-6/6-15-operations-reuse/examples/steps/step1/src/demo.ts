import { runAgent } from './agent.ts';
import type { ReplayCase } from './contracts.ts';
import { routeFeedback, type ConfirmedException } from './feedback.ts';
import { promote, rollback, templateFor, type Release } from './releases.ts';
import { evidence, exception, lodgingEvidence, ordinary, v1, v2 } from './templates.ts';

const initial: Release = { stable: v1, pilot: v1 };
const baseline: readonly ReplayCase[] = [
  { id: 'ordinary', request: ordinary, expected: { kind: 'draft', citation: lodgingEvidence } },
];

function show(label: string, template: typeof v1, request: typeof ordinary): void {
  const { templateVersion, decision } = runAgent(template, request, evidence);
  const result =
    decision.kind === 'draft'
      ? `待确认草稿｜${decision.citation.excerpt}｜${decision.citation.library}/${decision.citation.document}@${decision.citation.revision}#${decision.citation.clause}`
      : `转人工｜${decision.reason}｜${decision.queue}`;
  console.log(`${label}｜${templateVersion}｜${result}`);
}

console.log('第 1 幕｜复现漏转人工（课堂模拟）');
show('普通问法', v1, ordinary);
show('指定酒店', v1, exception);

console.log('\n第 2 幕｜值班分流并重放');
const feedback: ConfirmedException = {
  report: { id: 'F-17', kind: 'missed-exception', observed: runAgent(v1, exception, evidence) },
  request: exception,
};
console.log(`反馈 ${feedback.report.id} → ${routeFeedback(feedback.report)}`);
const bad = promote(initial, { ...v1, version: 'agent-bad' }, feedback, baseline, evidence);
console.log(
  `原规则候选失败：${bad.failures.join('、') || '无'}；试点：${bad.release.pilot.version}`,
);

console.log('\n第 3 幕｜通过回归后只切试点');
const { release, failures } = promote(initial, v2, feedback, baseline, evidence);
console.log(`修订候选失败：${failures.join('、') || '无'}`);
show('试点指定酒店', templateFor(release, 'pilot'), exception);
show('试点普通问法', templateFor(release, 'pilot'), ordinary);
show('常规组指定酒店', templateFor(release, 'stable'), exception);

console.log('\n第 4 幕｜课堂回退演练');
const restored = rollback(release);
console.log(`试点：${restored.pilot.version}；常规：${restored.stable.version}（保持原版）`);
show('回退后试点指定酒店（复现旧缺陷）', templateFor(restored, 'pilot'), exception);
console.log('值班动作：指定酒店请求先由人工接管；按运行版本回查本次试点生成的草稿。');
