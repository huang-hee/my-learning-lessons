import type { Sample, WindowStats } from './types.ts';

export interface WindowRange {
  version: string;
  /** 从这一刻开始，包含 */
  from: number;
  /** 到这一刻为止，不包含 */
  to: number;
}

/** 第 1 步：统计某个版本在一段时间里的请求 */
export function summarize(samples: readonly Sample[], range: WindowRange): WindowStats {
  void samples;
  return { ...range, requests: 0, failures: 0, errorRate: null, ttftP95Ms: null };
}
