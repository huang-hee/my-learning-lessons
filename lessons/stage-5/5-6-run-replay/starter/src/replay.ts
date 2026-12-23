// 回放用到的类型。这个文件是现成的，练习里不用改。
import type { AgentEvent } from './events.ts';
import type { RunTimeline, TimelineLog } from './model.ts';

// region entry
/** 时间轴上的一条事件 */
export type ReplayEntry = {
  event: AgentEvent;
  /** 离开头多少毫秒，按录制时的真实时间 */
  offsetMs: number;
  /** 在播放条上的位置，长时间的等待已经压缩 */
  playMs: number;
};
// endregion entry

// region frame
/** 应用了前 count 条事件之后的状态。只读，可以存起来反复用 */
export type Frame = {
  count: number;
  /** 5.5 的投影结果 */
  log: TimelineLog;
  /** 键是 message_id，值是拼好的回复 */
  messages: ReadonlyMap<string, string>;
};

/** 页面在某个位置要显示的东西 */
export type Snapshot = {
  count: number;
  run: RunTimeline;
  messages: ReadonlyMap<string, string>;
};
// endregion frame

// region replay
export type Replay = {
  runId: string;
  entries: readonly ReplayEntry[];
  /** 播放条的总长 */
  durationMs: number;
  /** 隔一段存一份的状态，拖动时从最近的一份往后算 */
  checkpoints: readonly Frame[];
};
// endregion replay
