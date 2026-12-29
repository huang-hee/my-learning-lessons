import type { Policy, Verdict, WindowStats } from './types.ts';

export function judge(stats: WindowStats, policy: Policy): Verdict {
  if (stats.requests < policy.minRequests) return 'thin';
  if (stats.errorRate !== null && stats.errorRate > policy.maxErrorRate) return 'breach';
  if (stats.ttftP95Ms !== null && stats.ttftP95Ms > policy.maxTtftP95Ms) return 'breach';
  return 'ok';
}

export type Decision = 'promote' | 'rollback' | 'wait';

/** 从最后一个窗口往前数，数出最近一段有多长 */
export function decide(verdicts: readonly Verdict[], policy: Policy): Decision {
  const last = verdicts.at(-1);
  let run = 0;
  for (let index = verdicts.length - 1; index >= 0 && verdicts[index] === last; index -= 1)
    run += 1;
  switch (last) {
    case 'breach':
      return run >= policy.breachWindows ? 'rollback' : 'wait';
    case 'ok':
      return run >= policy.okWindows ? 'promote' : 'wait';
    default:
      return 'wait';
  }
}
