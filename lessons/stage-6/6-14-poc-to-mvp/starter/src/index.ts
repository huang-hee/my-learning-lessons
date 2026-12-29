import type { Decision, Plan, ReviewRow, Summary } from './forms.ts';

export function inWindow(plan: Plan, row: ReviewRow): boolean {
  const received = Date.parse(row.receivedAt);
  return received >= Date.parse(plan.startAt) && received < Date.parse(plan.endAt);
}

/** 这条记录算不算进本轮的统计 */
export function eligible(plan: Plan, row: ReviewRow): boolean {
  return inWindow(plan, row) && row.origin !== 'health-check';
}

export function summarize(plan: Plan, rows: readonly ReviewRow[], reviewAt: string): Summary {
  void reviewAt;
  const usable = rows.filter((row) => eligible(plan, row) && row.outcome === 'usable').length;
  return {
    usable,
    standardTotal: usable,
    exceptionCoverage: {},
    failedHandoffs: [],
    criticalIds: [],
  };
}

export function decide(plan: Plan, summary: Summary, reviewAt: string): Decision {
  void [plan, summary, reviewAt];
  return 'hold';
}
