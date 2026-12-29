import type { Policy, Verdict, WindowStats } from './types.ts';

// region judge
/** 一个窗口达不达标 */
export function judge(stats: WindowStats, policy: Policy): Verdict {
  if (stats.requests < policy.minRequests) return 'thin';
  const tooManyErrors = (stats.errorRate ?? 0) > policy.maxErrorRate;
  const tooSlow = (stats.ttftP95Ms ?? 0) > policy.maxTtftP95Ms;
  return tooManyErrors || tooSlow ? 'breach' : 'ok';
}
// endregion judge

export type Decision = 'promote' | 'rollback' | 'wait';

// region decide
/** 看最近连续几个窗口，决定放量、回滚还是继续等 */
export function decide(verdicts: readonly Verdict[], policy: Policy): Decision {
  const lastAre = (count: number, verdict: Verdict) =>
    verdicts.length >= count && verdicts.slice(-count).every((item) => item === verdict);
  if (lastAre(policy.breachWindows, 'breach')) return 'rollback';
  if (lastAre(policy.okWindows, 'ok')) return 'promote';
  return 'wait';
}
// endregion decide
