export type Timing = { firstMs?: number; doneMs?: number };
export type Verdict = '逐段到达' | '集中到达' | '证据不足';

// #region classify
export function classify({ firstMs, doneMs }: Timing): Verdict {
  if (
    firstMs === undefined ||
    doneMs === undefined ||
    !Number.isFinite(firstMs) ||
    !Number.isFinite(doneMs) ||
    firstMs < 0 ||
    doneMs < firstMs
  ) {
    return '证据不足';
  }
  return doneMs - firstMs >= 200 ? '逐段到达' : '集中到达';
}
// #endregion classify
