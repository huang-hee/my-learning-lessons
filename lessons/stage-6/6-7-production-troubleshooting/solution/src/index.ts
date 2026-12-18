import { sameCitation, samples, type Action, type Probe, type Sample } from './lab.ts';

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

// #region observation
function observe(row: Probe): 'fresh' | Action | null {
  if (row.status === 500 && row.signal === 'template_missing' && row.build === 'canary') {
    return 'rollback';
  }
  if (row.status === 504 && row.signal === 'enrichment_timeout') return 'evidence-only';
  if (row.status === 200 && row.mode === 'draft') {
    if (sameCitation(row.citation, row.expected)) return 'fresh';
    if (
      row.citation?.library === row.expected.library &&
      row.citation.version < row.expected.version
    ) {
      return 'refresh-travel-cache';
    }
  }
  return null;
}
// #endregion observation

// #region choose-action
export function chooseAction(window: readonly Probe[]): Action | null {
  function shows(sample: Sample, result: ReturnType<typeof observe>): boolean {
    const rows = window.filter((row) => row.sample === sample);
    return rows.length > 0 && rows.every((row) => observe(row) === result);
  }

  if (!shows('finance-primary', 'fresh')) return null;
  if (shows('travel-primary', 'fresh') && shows('travel-canary', 'rollback')) {
    return 'rollback';
  }
  if (shows('travel-primary', 'evidence-only') && shows('travel-canary', 'evidence-only')) {
    return 'evidence-only';
  }
  if (
    shows('travel-primary', 'refresh-travel-cache') &&
    shows('travel-canary', 'refresh-travel-cache')
  ) {
    return 'refresh-travel-cache';
  }
  return null;
}
// #endregion choose-action

// #region verify
export function verify(action: Action, window: readonly Probe[]): boolean {
  if (!samples.every((sample) => window.some((row) => row.sample === sample))) return false;

  return window.every((row) => {
    const expectedMode =
      action === 'evidence-only' && row.expected.library === 'travel' ? 'manual' : 'draft';
    return (
      row.status === 200 &&
      sameCitation(row.citation, row.expected) &&
      row.mode === expectedMode &&
      (action !== 'rollback' || row.build === 'stable')
    );
  });
}
// #endregion verify
