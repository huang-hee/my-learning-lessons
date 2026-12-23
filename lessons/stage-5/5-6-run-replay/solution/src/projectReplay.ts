// region imports
import type { AgentEvent } from './events.ts';
import { normalizeReplay } from './normalizeReplay.ts';
import type { Frame, Replay, ReplayEntry, Snapshot } from './replay.ts';
import { emptyLog, receive, view } from './timeline.ts';
// endregion imports

// region step
/** 在上一个状态后面再应用一条。工具和任务的规则全在 5.5 的 receive 里 */
function step(frame: Frame, event: AgentEvent): Frame {
  const log = receive(frame.log, [event]);
  // 停在缺口前、任务已经结束、或者这次调用不该收到它，都算没有采用，回复也不能变
  const adopted =
    log.run.lastSeq === event.seq &&
    log.run.illegalEvents.length === frame.log.run.illegalEvents.length;
  return {
    count: frame.count + 1,
    log,
    messages: adopted ? applyMessage(frame.messages, event) : frame.messages,
  };
}

function applyMessage(messages: Frame['messages'], event: AgentEvent): Frame['messages'] {
  switch (event.type) {
    case 'message.delta': {
      const { message_id: id, delta } = event.data;
      return new Map(messages).set(id, (messages.get(id) ?? '') + delta);
    }
    case 'message.completed':
      return new Map(messages).set(event.data.message_id, event.data.content);
    default:
      return messages;
  }
}
// endregion step

// region append
/** 每隔多少条存一份状态 */
const EVERY = 50;

export function emptyReplay(runId: string): Replay {
  const start: Frame = { count: 0, log: emptyLog(runId), messages: new Map() };
  return { runId, entries: [], durationMs: 0, checkpoints: [start] };
}

/** 收下新事件。前面没变的部分，检查点接着用 */
export function append(replay: Replay, events: readonly AgentEvent[]): Replay {
  const known = replay.entries.map((entry) => entry.event);
  const entries = normalizeReplay([...known, ...events], replay.runId);
  if (entries.length === known.length) return replay;

  const changed = entries.findIndex((entry, index) => entry.event !== known[index]);
  const checkpoints = replay.checkpoints.filter((frame) => frame.count <= changed);
  let frame = checkpoints.at(-1)!;
  for (const entry of entries.slice(frame.count)) {
    frame = step(frame, entry.event);
    if (frame.count % EVERY === 0) checkpoints.push(frame);
  }
  return { ...replay, entries, durationMs: entries.at(-1)?.playMs ?? 0, checkpoints };
}
// endregion append

// region frame-at
/** 播放条停在 playMs 时的状态 */
export function frameAt(replay: Replay, playMs: number): Snapshot {
  const count = countUntil(replay.entries, playMs);
  let frame = replay.checkpoints[Math.floor(count / EVERY)]!;
  for (const entry of replay.entries.slice(frame.count, count)) {
    frame = step(frame, entry.event);
  }
  return { count, run: view(frame.log), messages: frame.messages };
}

/** 到 playMs 为止有几条事件，正好落在 playMs 上的也算。位置只增不减，可以二分查找 */
function countUntil(entries: readonly ReplayEntry[], playMs: number): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (entries[middle]!.playMs <= playMs) low = middle + 1;
    else high = middle;
  }
  return low;
}
// endregion frame-at
