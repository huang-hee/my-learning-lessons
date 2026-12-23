// region normalize
import type { AgentEvent } from './events.ts';
import type { ReplayEntry } from './replay.ts';

/** 两条事件隔得再久，播放时也只等这么久 */
export const IDLE_LIMIT_MS = 3000;

export function normalizeReplay(events: readonly AgentEvent[], runId: string): ReplayEntry[] {
  const bySeq = new Map<number, AgentEvent>();
  for (const event of events) {
    if (event.run_id === runId && !bySeq.has(event.seq)) bySeq.set(event.seq, event);
  }

  const ordered = [...bySeq.values()].sort((left, right) => left.seq - right.seq);
  const first = ordered[0];
  if (!first) return [];

  const originMs = Date.parse(first.at);
  let offsetMs = 0;
  let playMs = 0;
  return ordered.map((event) => {
    // 时钟往回跳时沿用上一条的时间，事件的先后不变
    const next = Math.max(offsetMs, Date.parse(event.at) - originMs);
    playMs += Math.min(next - offsetMs, IDLE_LIMIT_MS);
    offsetMs = next;
    return { event, offsetMs, playMs };
  });
}
// endregion normalize

// region real-offset
/** 播放条上的位置对应录制时的第几毫秒。压缩过的那一段里，真实时间走得更快 */
export function realOffset(entries: readonly ReplayEntry[], playMs: number): number {
  const next = entries.findIndex((entry) => entry.playMs > playMs);
  const after = entries[next];
  const before = entries.at(next === -1 ? -1 : next - 1);
  if (!before) return 0;
  if (!after) return before.offsetMs;
  const progress = (playMs - before.playMs) / (after.playMs - before.playMs);
  return Math.round(before.offsetMs + progress * (after.offsetMs - before.offsetMs));
}
// endregion real-offset
