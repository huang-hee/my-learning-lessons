import type { LogEntry, NodeId, NodeState, ReportArgs, RunView, Status } from './contracts.ts';
import type { RunTimeline, ToolSpan } from './timeline/model.ts';
import { emptyLog, receive } from './timeline/timeline.ts';

const titles: Record<NodeId, string> = {
  ask: '检索制度',
  review: '人工确认',
  save: '生成报告',
};

export function initialView(): RunView {
  return project('', []);
}

// #region project
/** 截到第 cutoff 号事件为止，页面上该显示什么。实时和回放都只用这一个函数 */
export function project(runId: string, entries: readonly LogEntry[], cutoff = Infinity): RunView {
  const events = entries.map(({ event }) => event).filter(({ seq }) => seq <= cutoff);
  // 去重、排序、停在缺号前面、终态之后不再采用，都由 5.5 的时间线负责
  const { run } = receive(emptyLog(runId), events);
  const [reply] = entries.flatMap(({ event, evidence = [], refusal }) =>
    event.type === 'message.completed' && event.run_id === runId && event.seq <= run.lastSeq
      ? [{ content: event.data.content, evidence, refusal }]
      : [],
  );
  const [tool] = run.tools;
  const refusal = reply?.refusal;
  const answer = refusal === undefined ? reply : undefined;
  const states = nodeStates(run, reply !== undefined, tool);

  return {
    status: statusOf(run.status),
    answer: answer?.content ?? '',
    citations: answer?.evidence ?? [],
    approval:
      tool?.status === 'waiting_approval' && run.status === 'waiting_approval'
        ? { callId: tool.callId, args: reportArgs(tool) }
        : null,
    report: tool?.status === 'completed' ? reportArgs(tool) : null,
    issue: refusal ?? tool?.error?.message ?? run.error?.message ?? '',
    nodes: (Object.keys(titles) as NodeId[]).map((id) => ({
      id,
      title: titles[id],
      state: states[id],
    })),
  };
}
// #endregion project

function statusOf(status: RunTimeline['status']): Status {
  return status === 'queued' || status === 'unknown' ? 'idle' : status;
}

function reportArgs(tool: ToolSpan): ReportArgs {
  const { title, content } = tool.arguments as { title: string; content: string };
  return { title, body: content };
}

// #region nodes
/** 三个节点各自走到哪了。只从时间线推，不另外记一份 */
function nodeStates(
  run: RunTimeline,
  replied: boolean,
  tool: ToolSpan | undefined,
): Record<NodeId, NodeState> {
  // 任务停下时还没做完的那一步：失败了，或者被跳过
  const unfinished: NodeState =
    run.status === 'failed' ? 'failed' : run.status === 'cancelled' ? 'skipped' : 'active';
  const ask = run.status === 'queued' ? 'ready' : replied ? 'done' : unfinished;
  if (!tool) {
    const rest = run.status === 'completed' ? 'skipped' : 'ready';
    return { ask, review: rest, save: rest };
  }
  const decision = tool.approvals.at(-1)?.status;
  if (decision !== 'approved' && decision !== 'rejected') {
    return { ask, review: unfinished, save: 'ready' };
  }
  if (decision === 'rejected') return { ask, review: 'done', save: 'skipped' };
  const settled = tool.status === 'completed' ? 'done' : tool.status === 'failed' ? 'failed' : null;
  return { ask, review: 'done', save: settled ?? unfinished };
}
// #endregion nodes
