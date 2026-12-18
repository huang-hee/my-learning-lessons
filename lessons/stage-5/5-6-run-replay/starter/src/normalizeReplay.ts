import type { ReplayEntry, RunEvent } from './events.ts';

export function normalizeReplay(events: readonly RunEvent[], runId: string): ReplayEntry[] {
  const matching = events.filter((event) => event.run_id === runId);
  const first = matching[0];
  if (!first) return [];

  return matching.map((event) => ({
    event,
    offsetMs: Date.parse(event.at) - Date.parse(first.at),
  }));
}
