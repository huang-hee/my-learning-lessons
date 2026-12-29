import type { Ticket, Window } from './tickets.ts';

// #region measures
export interface Ratio {
  count: number;
  of: number;
}

export interface Measures {
  /** 排除的工单号。窗口外的测试工单只记在 outOfWindow 里 */
  excluded: { outOfWindow: string[]; tests: string[] };
  /** 重复报修 / 窗口内的有效报修 */
  duplicates: Ratio;
  /** 需要补问的工单 / 去掉重复之后的工单 */
  followUp: Ratio;
  /** 补问用时的中位数。用了几张算的、有几张没登记，都要写出来 */
  followUpMinutes: { median: number | null; counted: number; missing: number };
}
// #endregion measures

export function measure(tickets: readonly Ticket[], window: Window): Measures {
  void window; // 起始代码把整份导出都算了进去，第 1 步改
  return {
    excluded: { outOfWindow: [], tests: [] },
    duplicates: { count: 0, of: tickets.length },
    followUp: { count: 0, of: tickets.length },
    followUpMinutes: { median: null, counted: 0, missing: 0 },
  };
}
