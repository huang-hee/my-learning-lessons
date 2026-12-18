import { exceptionKinds, type ExceptionKind, type Plan } from './plan.ts';

export interface ReviewRow {
  id: string;
  receivedAt: string;
  team: string;
  topic: string;
  origin: 'case' | 'retry' | 'health-check';
  scenario: 'standard' | ExceptionKind;
  outcome: 'usable' | 'handed-off' | 'incorrect' | 'pending';
  critical: boolean;
}

export interface Summary {
  usable: number;
  standardTotal: number;
  exceptionCoverage: Record<ExceptionKind, number>;
  failedHandoffs: string[];
  criticalIds: string[];
}

export type Decision = 'stop' | 'hold' | 'iterate' | 'pilot';

export function inWindow(plan: Plan, row: ReviewRow): boolean {
  const received = Date.parse(row.receivedAt);
  return received >= Date.parse(plan.startAt) && received < Date.parse(plan.endAt);
}

// #region eligible
export function eligible(plan: Plan, row: ReviewRow): boolean {
  return (
    inWindow(plan, row) &&
    row.team === plan.team &&
    row.topic === plan.topic &&
    row.origin === 'case'
  );
}
// #endregion eligible

// #region summary
export function summarize(plan: Plan, rows: readonly ReviewRow[]): Summary {
  const included = rows.filter((row) => eligible(plan, row));
  const standard = included.filter((row) => row.scenario === 'standard');
  const exceptions = included.filter((row) => row.scenario !== 'standard');

  return {
    usable: standard.filter((row) => row.outcome === 'usable').length,
    standardTotal: standard.length,
    exceptionCoverage: {
      unknown: exceptions.filter((row) => row.scenario === 'unknown').length,
      conflict: exceptions.filter((row) => row.scenario === 'conflict').length,
      'no-access': exceptions.filter((row) => row.scenario === 'no-access').length,
    },
    failedHandoffs: exceptions.filter((row) => row.outcome !== 'handed-off').map((row) => row.id),
    criticalIds: rows.filter((row) => inWindow(plan, row) && row.critical).map((row) => row.id),
  };
}
// #endregion summary

// #region decision
export function decide(plan: Plan, summary: Summary, reviewAt: string): Decision {
  if (summary.criticalIds.length > 0) return 'stop';

  const missingScenarios = exceptionKinds.some(
    (scenario) => summary.exceptionCoverage[scenario] < plan.minPerException,
  );
  if (
    Date.parse(reviewAt) < Date.parse(plan.endAt) ||
    summary.standardTotal < plan.minStandard ||
    missingScenarios
  ) {
    return 'hold';
  }

  const belowTarget = summary.usable * 100 < summary.standardTotal * plan.targetPercent;
  if (summary.failedHandoffs.length > 0 || belowTarget) return 'iterate';

  return 'pilot';
}
// #endregion decision
