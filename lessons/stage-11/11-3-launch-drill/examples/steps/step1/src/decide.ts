import type { Policy, Verdict, WindowStats } from './types.ts';

/** 第 2 步：一个窗口达不达标 */
export function judge(stats: WindowStats, policy: Policy): Verdict {
  void stats;
  void policy;
  return 'thin';
}

export type Decision = 'promote' | 'rollback' | 'wait';

/** 第 2 步：看最近连续几个窗口，决定放量、回滚还是继续等 */
export function decide(verdicts: readonly Verdict[], policy: Policy): Decision {
  void verdicts;
  void policy;
  return 'wait';
}
