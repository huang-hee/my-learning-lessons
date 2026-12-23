import type { AgentEvent } from './events.ts';
import { normalizeReplay } from './normalizeReplay.ts';
import type { Frame, Replay, Snapshot } from './replay.ts';
import { emptyLog, receive, view } from './timeline.ts';

const cache = new WeakMap<Replay, Frame[]>();
const STRIDE = 64;

export function emptyReplay(runId: string): Replay {
  return { runId, entries: [], durationMs: 0, checkpoints: [] };
}

export function append(replay: Replay, events: readonly AgentEvent[]): Replay {
  const all = replay.entries.map((entry) => entry.event).concat(events);
  const entries = normalizeReplay(all, replay.runId);
  return { ...replay, entries, durationMs: entries.at(-1)?.playMs ?? 0 };
}

export function frameAt(replay: Replay, playMs: number): Snapshot {
  const visible = replay.entries.filter((entry) => entry.playMs <= playMs);
  const saved = cache.get(replay) ?? [
    { count: 0, log: emptyLog(replay.runId), messages: new Map<string, string>() },
  ];
  cache.set(replay, saved);
  let { count, log, messages } = saved.findLast((frame) => frame.count <= visible.length)!;
  while (count < visible.length) {
    const { event } = visible[count]!;
    const ignored = log.run.illegalEvents.length;
    log = receive(log, [event]);
    count += 1;
    if (log.pending.size === 0 && log.run.illegalEvents.length === ignored) {
      if (event.type === 'message.completed') {
        messages = new Map([...messages, [event.data.message_id, event.data.content]]);
      }
      if (event.type === 'message.delta') {
        const text = (messages.get(event.data.message_id) ?? '') + event.data.delta;
        messages = new Map([...messages, [event.data.message_id, text]]);
      }
    }
    if (count % STRIDE === 0 && !saved.some((frame) => frame.count === count)) {
      saved.push({ count, log, messages });
    }
  }
  return { count, run: view(log), messages };
}
