import type { AgentEvent } from './events.ts';
import type { ReplayEntry } from './replay.ts';

export const IDLE_LIMIT_MS = 3000;

export function normalizeReplay(events: readonly AgentEvent[], runId: string): ReplayEntry[] {
  const own = events
    .filter((event) => event.run_id === runId)
    .toSorted((left, right) => left.seq - right.seq)
    .filter((event, index, list) => list[index - 1]?.seq !== event.seq);
  return own.reduce<ReplayEntry[]>((entries, event) => {
    const last = entries.at(-1) ?? { offsetMs: 0, playMs: 0 };
    const elapsed = Date.parse(event.at) - Date.parse(own[0]!.at);
    const wait = Math.max(0, elapsed - last.offsetMs);
    entries.push({
      event,
      offsetMs: last.offsetMs + wait,
      playMs: last.playMs + (wait > IDLE_LIMIT_MS ? IDLE_LIMIT_MS : wait),
    });
    return entries;
  }, []);
}

export function realOffset(entries: readonly ReplayEntry[], playMs: number): number {
  let real = 0;
  entries.forEach((entry, index) => {
    const start = entries[index - 1] ?? entry;
    if (playMs >= entry.playMs) real = entry.offsetMs;
    else if (playMs > start.playMs) {
      const share = (playMs - start.playMs) / (entry.playMs - start.playMs);
      real = start.offsetMs + Math.round(share * (entry.offsetMs - start.offsetMs));
    }
  });
  return real;
}
