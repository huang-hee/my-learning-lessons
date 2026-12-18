import { type ExceptionKind, type Plan } from './plan.ts';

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

export function summarize(plan: Plan, rows: readonly ReviewRow[]): Summary {
  const usable = rows.filter((row) => eligible(plan, row) && row.outcome === 'usable').length;
  return {
    usable,
    standardTotal: usable,
    exceptionCoverage: { unknown: 0, conflict: 0, 'no-access': 0 },
    failedHandoffs: [],
    criticalIds: [],
  };
}

export const decide: (plan: Plan, summary: Summary, reviewAt: string) => Decision = () => 'hold';
