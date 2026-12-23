// 一次运行的当前状态：5.5 的时间线，加上正在生成的回答。这个文件是现成的，练习里不用改。
import type { AgentEvent } from './events.ts';
import type { RunTimeline, TimelineLog } from './model.ts';
import { emptyLog, receive, view } from './timeline.ts';

// region live-run
export type Reply = { id: string; text: string };

export type LiveRun = {
  log: TimelineLog;
  /** 每来一条事件，lastSeq 都会变，所以 run 每次都是新对象；没有新步骤时 run.tools 还是原来那个 */
  run: RunTimeline;
  reply: Reply | null;
};
// endregion live-run

export function emptyRun(runId: string): LiveRun {
  const log = emptyLog(runId);
  return { log, run: log.run, reply: null };
}

// region apply
export function applyEvents(live: LiveRun, events: readonly AgentEvent[]): LiveRun {
  const log = receive(live.log, events);
  if (log === live.log) return live;
  return { log, run: view(log), reply: appendText(live, log.run.lastSeq, events) };
}
// endregion apply

/** 只拼这一次真正应用了的文字：重复的和排在缺口后面的都不算 */
function appendText(live: LiveRun, lastSeq: number, events: readonly AgentEvent[]): Reply | null {
  const applied = new Map<number, AgentEvent>();
  for (const event of [...live.log.pending.values(), ...events]) {
    if (event.run_id !== live.run.runId) continue;
    if (event.seq > live.run.lastSeq && event.seq <= lastSeq) applied.set(event.seq, event);
  }
  let reply = live.reply;
  for (const event of [...applied.values()].sort((left, right) => left.seq - right.seq)) {
    if (event.type !== 'message.delta') continue;
    const { message_id: id, delta } = event.data;
    reply = { id, text: (reply?.id === id ? reply.text : '') + delta };
  }
  return reply;
}
