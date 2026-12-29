import type { Ticket, Window } from './tickets.ts';

export type Ratio = { count: number; of: number };

export type Measures = {
  excluded: { outOfWindow: string[]; tests: string[] };
  duplicates: Ratio;
  followUp: Ratio;
  followUpMinutes: { median: number | null; counted: number; missing: number };
};

const toMs = (text: string) => Date.parse(`${text.replace(' ', 'T')}:00Z`);

export const measure = (tickets: readonly Ticket[], window: Window): Measures => {
  const result: Measures = {
    excluded: { outOfWindow: [], tests: [] },
    duplicates: { count: 0, of: 0 },
    followUp: { count: 0, of: 0 },
    followUpMinutes: { median: null, counted: 0, missing: 0 },
  };
  const minutes: number[] = [];
  for (const ticket of tickets) {
    const at = toMs(ticket.reportedAt);
    if (at < toMs(window.from) || at >= toMs(window.to)) {
      result.excluded.outOfWindow.push(ticket.id);
      continue;
    }
    if (ticket.outcome === '测试') {
      result.excluded.tests.push(ticket.id);
      continue;
    }
    result.duplicates.of += 1;
    if (ticket.duplicateOf) {
      result.duplicates.count += 1;
      continue;
    }
    result.followUp.of += 1;
    if (ticket.followUps === 0) continue;
    result.followUp.count += 1;
    if (ticket.followUpMinutes === null) result.followUpMinutes.missing += 1;
    else minutes.push(ticket.followUpMinutes);
  }
  const sorted = minutes.toSorted((a, b) => a - b);
  const low = sorted[Math.ceil(sorted.length / 2) - 1];
  const high = sorted[Math.floor(sorted.length / 2)];
  if (low !== undefined && high !== undefined) result.followUpMinutes.median = (low + high) / 2;
  result.followUpMinutes.counted = sorted.length;
  return result;
};
