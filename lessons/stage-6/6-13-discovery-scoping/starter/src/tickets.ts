import { readFileSync } from 'node:fs';

// #region ticket
export interface Ticket {
  id: string;
  /** 本地时间，写成「2026-06-15 08:20」 */
  reportedAt: string;
  store: string;
  category: string;
  channel: string;
  text: string;
  followUps: number;
  /** 补问用了多少分钟；调度员没有登记时为 null */
  followUpMinutes: number | null;
  outcome: string;
  /** 重复报修挂到的原工单；不是重复报修时为空字符串 */
  duplicateOf: string;
  affectsBusiness: boolean;
}

/** 统计窗口，含 from，不含 to */
export interface Window {
  from: string;
  to: string;
}
// #endregion ticket

export const exportWindow: Window = { from: '2026-06-15 00:00', to: '2026-06-22 00:00' };

export function parseTickets(text: string): Ticket[] {
  const [, ...lines] = text.trimEnd().split(/\r?\n/u);
  return lines.map((line) => {
    const cells = line.split('\t');
    const cell = (index: number) => cells[index] ?? '';
    return {
      id: cell(0),
      reportedAt: cell(1),
      store: cell(2),
      category: cell(3),
      channel: cell(4),
      text: cell(5),
      followUps: Number(cell(6)),
      followUpMinutes: cell(7) === '' ? null : Number(cell(7)),
      outcome: cell(8),
      duplicateOf: cell(9),
      affectsBusiness: cell(10) === '是',
    };
  });
}

export function loadTickets(): Ticket[] {
  return parseTickets(readFileSync(new URL('../materials/tickets.tsv', import.meta.url), 'utf8'));
}
