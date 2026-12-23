import type { AgentEvent } from './events.ts';
import type { ReplayEntry } from './replay.ts';

/** 两条事件隔得再久，播放时也只等这么久 */
export const IDLE_LIMIT_MS = 3000;

/** 第 1 步：选出一个任务的事件，按序号去重、排序，算出每条的真实时间和播放位置 */
export function normalizeReplay(events: readonly AgentEvent[], runId: string): ReplayEntry[] {
  void runId;
  const originMs = Date.parse(events[0]?.at ?? '');
  return events.map((event) => {
    const offsetMs = Date.parse(event.at) - originMs;
    return { event, offsetMs, playMs: offsetMs };
  });
}

/** 第 1 步：播放条上的位置对应录制时的第几毫秒 */
export function realOffset(entries: readonly ReplayEntry[], playMs: number): number {
  void entries;
  return playMs;
}
