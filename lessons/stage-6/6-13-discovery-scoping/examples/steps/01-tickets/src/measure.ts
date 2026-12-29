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

// #region measure
function median(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle]!;
  return sorted.length % 2 === 1 ? upper : (sorted[middle - 1]! + upper) / 2;
}

export function measure(tickets: readonly Ticket[], window: Window): Measures {
  // 时间都写成「年-月-日 时:分」，位数固定，按字符串比较就是按时间先后比较
  const isInside = (ticket: Ticket) =>
    ticket.reportedAt >= window.from && ticket.reportedAt < window.to;

  const inside = tickets.filter(isInside);
  const reports = inside.filter((ticket) => ticket.outcome !== '测试');
  const originals = reports.filter((ticket) => ticket.duplicateOf === '');
  const asked = originals.filter((ticket) => ticket.followUps > 0);
  const minutes = asked
    .flatMap((ticket) => (ticket.followUpMinutes === null ? [] : [ticket.followUpMinutes]))
    .sort((a, b) => a - b);

  return {
    excluded: {
      outOfWindow: tickets.filter((ticket) => !isInside(ticket)).map((ticket) => ticket.id),
      tests: inside.filter((ticket) => ticket.outcome === '测试').map((ticket) => ticket.id),
    },
    duplicates: { count: reports.length - originals.length, of: reports.length },
    followUp: { count: asked.length, of: originals.length },
    followUpMinutes: {
      median: median(minutes),
      counted: minutes.length,
      missing: asked.length - minutes.length,
    },
  };
}
// #endregion measure
