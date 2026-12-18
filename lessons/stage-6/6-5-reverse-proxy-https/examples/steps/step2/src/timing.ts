export type Timing = { firstMs?: number; doneMs?: number };
export type Verdict = '逐段到达' | '集中到达' | '证据不足';

export function classify(timing: Timing): Verdict {
  void timing;
  return '证据不足';
}
