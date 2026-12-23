import type { AgentEvent } from './events.ts';
import { normalizeReplay } from './normalizeReplay.ts';
import type { Frame, Replay, Snapshot } from './replay.ts';
import { emptyLog, view } from './timeline.ts';

export function emptyReplay(runId: string): Replay {
  const start: Frame = { count: 0, log: emptyLog(runId), messages: new Map() };
  return { runId, entries: [], durationMs: 0, checkpoints: [start] };
}

/** 第 2 步：收下新事件，隔一段存一份检查点 */
export function append(replay: Replay, events: readonly AgentEvent[]): Replay {
  const known = replay.entries.map((entry) => entry.event);
  const entries = normalizeReplay([...known, ...events], replay.runId);
  return { ...replay, entries, durationMs: entries.at(-1)?.playMs ?? 0 };
}

/** 第 2 步：播放条停在 playMs 时的状态 */
export function frameAt(replay: Replay, playMs: number): Snapshot {
  void playMs;
  return { count: 0, run: view(emptyLog(replay.runId)), messages: new Map() };
}
