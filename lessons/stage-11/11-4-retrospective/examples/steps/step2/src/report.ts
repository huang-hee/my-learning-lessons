import type { Problem, ReviewPlan, Role, Row } from './types.ts';

/** 自查表，每项能力一行 */
export function renderTable(role: Role, rows: readonly Row[]): string {
  const lines = rows.map(({ ability, products, gap, stepId }) => {
    const label = gap ? (ability.must ? '缺口' : '加分') : '具备';
    const right = gap
      ? `学过 ${ability.lessons.join('、')}，${stepId === null ? '还没有安排' : `靠 ${stepId} 补`}`
      : products.join('、');
    return `- ${label} ${ability.title}：${right}`;
  });
  return [`## 能力自查：${role.title}`, '', ...lines].join('\n');
}

export function renderProblems(problems: readonly Problem[]): string {
  if (problems.length === 0) return '计划检查：没有问题';
  const lines = problems.map(({ path, message }) => `- ${path}：${message}`);
  return [`计划检查：${problems.length} 处问题`, ...lines].join('\n');
}

/** 写给别人看的那一页 */
export function renderPlan(plan: ReviewPlan, role: Role, rows: readonly Row[]): string {
  const decisions = plan.decisions.flatMap((item) => [
    `### ${item.question}`,
    '',
    `- 当时能选的：${item.options.join('；')}`,
    `- 选了：${item.choice}`,
    `- 因为：${item.reason}`,
    `- 代价：${item.cost}`,
    `- 什么时候重新选：${item.revisit}`,
    `- 依据：${item.evidence.join('、')}`,
    '',
  ]);
  const claims = plan.claims.map((item) =>
    item.status === 'verified'
      ? `- 核对过：${item.claim}（${item.evidence.join('、')}）`
      : `- 还没核对：${item.claim}（靠 ${item.next ?? ''}）`,
  );
  const risks = plan.risks.map((item) => `- ${item.risk}（靠 ${item.next}）`);
  const steps = plan.nextSteps.map(
    (item) =>
      `- ${item.id} ${item.action}\n  - 谁：${item.owner}\n  - 样本：${item.sample}\n  - 完成：${item.doneWhen}`,
  );
  return [
    `# ${plan.title}`,
    '',
    plan.scope,
    '',
    '## 取舍',
    '',
    ...decisions,
    '## 结论',
    '',
    ...claims,
    '',
    '## 风险',
    '',
    ...risks,
    '',
    renderTable(role, rows),
    '',
    '## 下一步',
    '',
    ...steps,
    '',
  ].join('\n');
}
