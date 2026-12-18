import type { Action, Probe, Sample } from './lab.ts';

export interface Totals {
  requests: number;
  serverErrors: number;
  stale: number;
  manual: number;
}

// #region summarize
export function summarize(window: readonly Probe[]): Partial<Record<Sample, Totals>> {
  void window;
  return {};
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
