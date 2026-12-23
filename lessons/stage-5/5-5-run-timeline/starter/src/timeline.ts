import type { AgentEvent } from './events.ts';
import type { RunTimeline, TimelineLog } from './model.ts';

// region empty
export function emptyLog(runId: string): TimelineLog {
  return {
    run: {
      runId,
      status: 'queued',
      startedAtMs: null,
      endedAtMs: null,
      output: null,
      error: null,
      tools: [],
      lastSeq: 0,
      gap: null,
      illegalEvents: [],
    },
    pending: new Map(),
  };
}
// endregion empty

/** 第 1 步：收下一批事件，按任务过滤、按序号去重，序号接得上的依次应用 */
export function receive(log: TimelineLog, events: readonly AgentEvent[]): TimelineLog {
  void events;
  return log;
}

/** 第 2 步：任务结束或者记录有缺口时，没有结果的行该怎么显示 */
export function view(log: TimelineLog): RunTimeline {
  return log.run;
}

// region build
/** 从头投影一遍。和一批一批 receive 的结果必须相同 */
export function buildTimeline(runId: string, events: readonly AgentEvent[]): RunTimeline {
  return view(receive(emptyLog(runId), events));
}
// endregion build
