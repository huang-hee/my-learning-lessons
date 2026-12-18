import { sameCitation, type Action, type Probe, type Sample } from './lab.ts';

export interface Totals {
  requests: number;
  serverErrors: number;
  stale: number;
  manual: number;
}

// #region summarize
export function summarize(window: readonly Probe[]): Partial<Record<Sample, Totals>> {
  const grouped: Partial<Record<Sample, Totals>> = {};
  for (const row of window) {
    const counts = (grouped[row.sample] ??= { requests: 0, serverErrors: 0, stale: 0, manual: 0 });
    counts.requests += 1;
    if (row.status >= 500) counts.serverErrors += 1;
    if (row.status === 200 && !sameCitation(row.citation, row.expected)) counts.stale += 1;
    if (row.status === 200 && row.mode === 'manual') counts.manual += 1;
  }
  return grouped;
}
// #endregion summarize

// #region choose-action
export function chooseAction(window: readonly Probe[]): Action | null {
  void window;
  return null;
}
// #endregion choose-action

// #region verify
export function verify(action: Action, window: readonly Probe[]): boolean {
  void action;
  void window;
  return false;
}
// #endregion verify
