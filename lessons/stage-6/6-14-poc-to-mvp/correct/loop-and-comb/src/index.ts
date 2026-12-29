import type { Decision, Plan, ReviewRow, Summary } from './forms.ts';

const ms = (at: string) => new Date(at).getTime();

export function inWindow(plan: Plan, row: ReviewRow): boolean {
  return ms(plan.startAt) <= ms(row.receivedAt) && ms(row.receivedAt) < ms(plan.endAt);
}

export function eligible(plan: Plan, row: ReviewRow): boolean {
  if (row.origin !== 'case') return false;
  if (row.team !== plan.team || row.topic !== plan.topic) return false;
  return inWindow(plan, row);
}

export function summarize(plan: Plan, rows: readonly ReviewRow[], reviewAt: string): Summary {
  const summary: Summary = {
    usable: 0,
    standardTotal: 0,
    exceptionCoverage: {},
    failedHandoffs: [],
    criticalIds: [],
  };
  for (const { kind } of plan.exceptions) summary.exceptionCoverage[kind] = 0;
  for (const row of rows) {
    const at = ms(row.receivedAt);
    if (row.critical && at >= ms(plan.startAt) && at <= ms(reviewAt)) {
      summary.criticalIds.push(row.id);
    }
    if (!eligible(plan, row)) continue;
    if (row.scenario === 'standard') {
      summary.standardTotal += 1;
      if (row.outcome === 'usable') summary.usable += 1;
      continue;
    }
    summary.exceptionCoverage[row.scenario] = (summary.exceptionCoverage[row.scenario] ?? 0) + 1;
    if (row.outcome !== 'handed-off') summary.failedHandoffs.push(row.id);
  }
  return summary;
}

export function decide(plan: Plan, summary: Summary, reviewAt: string): Decision {
  const { usable, standardTotal, exceptionCoverage, failedHandoffs, criticalIds } = summary;
  if (criticalIds.length) return 'stop';
  const enough =
    ms(reviewAt) >= ms(plan.endAt) &&
    standardTotal >= plan.minStandard &&
    plan.exceptions.every(({ kind, min }) => (exceptionCoverage[kind] ?? 0) >= min);
  if (!enough) return 'hold';
  const passed = usable / standardTotal >= plan.targetPercent / 100;
  return passed && failedHandoffs.length === 0 ? 'pilot' : 'iterate';
}
