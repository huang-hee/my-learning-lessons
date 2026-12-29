import type { Decision, Plan, ReviewRow, Summary } from './forms.ts';

export function inWindow(plan: Plan, row: ReviewRow): boolean {
  const received = Date.parse(row.receivedAt);
  return received >= Date.parse(plan.startAt) && received < Date.parse(plan.endAt);
}

// #region eligible
/** 这条记录算不算进本轮的统计 */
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
export function summarize(plan: Plan, rows: readonly ReviewRow[], reviewAt: string): Summary {
  const included = rows.filter((row) => eligible(plan, row));
  const standard = included.filter((row) => row.scenario === 'standard');
  const exceptions = included.filter((row) => row.scenario !== 'standard');

  // 严重事件不看团队、主题、来源，也不看窗口何时结束：开始之后、复盘之前发生的都算
  const happened = (row: ReviewRow) => {
    const at = Date.parse(row.receivedAt);
    return at >= Date.parse(plan.startAt) && at <= Date.parse(reviewAt);
  };

  return {
    usable: standard.filter((row) => row.outcome === 'usable').length,
    standardTotal: standard.length,
    exceptionCoverage: Object.fromEntries(
      plan.exceptions.map(({ kind }) => [
        kind,
        exceptions.filter((row) => row.scenario === kind).length,
      ]),
    ),
    failedHandoffs: exceptions.filter((row) => row.outcome !== 'handed-off').map((row) => row.id),
    criticalIds: rows.filter((row) => row.critical && happened(row)).map((row) => row.id),
  };
}
// #endregion summary

export function decide(plan: Plan, summary: Summary, reviewAt: string): Decision {
  void [plan, summary, reviewAt];
  return 'hold';
}
