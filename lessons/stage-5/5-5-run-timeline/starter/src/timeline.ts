import type { AgentEvent } from './events.ts';
import type { RunTimeline } from './model.ts';

// region empty
export function emptyTimeline(id: string): RunTimeline {
  return {
    id,
    status: 'queued',
    startedAtMs: null,
    endedAtMs: null,
    durationMs: null,
    detail: null,
    tools: [],
  };
}
// endregion empty

export const buildTimeline: (
  runId: string,
  events: readonly AgentEvent[],
  nowMs: number,
) => RunTimeline = emptyTimeline;
