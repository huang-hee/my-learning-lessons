import type { ReplayEntry, RunEvent } from './events.ts';

// #region normalize
export function normalizeReplay(events: readonly RunEvent[], runId: string): ReplayEntry[] {
  const bySequence = new Map<number, RunEvent>();
  for (const event of events) {
    if (event.run_id === runId && !bySequence.has(event.seq)) {
      bySequence.set(event.seq, event);
    }
  }

  const ordered = [...bySequence.values()].sort((left, right) => left.seq - right.seq);
  const first = ordered[0];
  if (!first) return [];

  const originMs = Date.parse(first.at);
  let offsetMs = 0;
  return ordered.map((event) => {
    offsetMs = Math.max(offsetMs, Date.parse(event.at) - originMs);
    return { event, offsetMs };
  });
}
// #endregion normalize
