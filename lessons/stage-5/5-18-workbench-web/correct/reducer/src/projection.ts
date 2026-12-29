import type { AgentEvent, LogEntry, NodeId, NodeState, ReportArgs, RunView } from './contracts.ts';

const titles: [NodeId, string][] = [
  ['ask', '检索制度'],
  ['review', '人工确认'],
  ['save', '生成报告'],
];

export function initialView(): RunView {
  return {
    status: 'idle',
    answer: '',
    citations: [],
    approval: null,
    report: null,
    issue: '',
    nodes: titles.map(([id, title]) => ({ id, title, state: 'ready' })),
  };
}

export function project(runId: string, entries: readonly LogEntry[], cutoff = Infinity): RunView {
  const bySeq = new Map<number, LogEntry>();
  for (const entry of entries) {
    if (entry.event.run_id === runId && entry.event.seq <= cutoff) {
      bySeq.set(entry.event.seq, entry);
    }
  }
  const memory: Memory = { callId: null, args: { title: '', body: '' } };
  let view = initialView();
  for (let seq = 1, entry = bySeq.get(seq); entry; entry = bySeq.get(++seq)) {
    view = step(view, entry, memory);
    if (['completed', 'failed', 'cancelled'].includes(view.status)) break;
  }
  return view;
}

type Memory = { callId: string | null; args: ReportArgs };

function step(view: RunView, entry: LogEntry, memory: Memory): RunView {
  const { event } = entry;
  const other = 'call_id' in event.data && memory.callId !== null;
  if (other && (event.data as { call_id: string }).call_id !== memory.callId) return view;
  switch (event.type) {
    case 'run.started':
      return mark({ ...view, status: 'running' }, { ask: 'active' });
    case 'message.completed':
      return mark(
        entry.refusal === undefined
          ? { ...view, answer: event.data.content, citations: entry.evidence ?? [] }
          : { ...view, issue: entry.refusal },
        { ask: 'done' },
      );
    case 'tool.requested':
      memory.callId = event.data.call_id;
      return mark(view, { review: 'active' });
    case 'tool.approval_required':
      memory.args = toReport(event);
      return {
        ...view,
        status: 'waiting_approval',
        approval: { callId: event.data.call_id, args: memory.args },
      };
    case 'tool.approval_resolved':
      memory.args = toReport(event);
      return mark(
        { ...view, status: 'running', approval: null },
        {
          review: 'done',
          save: event.data.decision === 'approve' ? 'active' : 'skipped',
        },
      );
    case 'tool.completed':
      return mark({ ...view, report: memory.args }, { save: 'done' });
    case 'tool.failed': {
      const rejected = event.data.error.code === 'tool_rejected';
      return mark(
        { ...view, issue: event.data.error.message },
        { save: rejected ? 'skipped' : 'failed' },
      );
    }
    case 'run.completed':
      return {
        ...view,
        status: 'completed',
        nodes: view.nodes.map((node) =>
          node.state === 'ready' ? { ...node, state: 'skipped' } : node,
        ),
      };
    case 'run.failed':
      return end({ ...view, status: 'failed', issue: event.data.error.message }, 'failed');
    case 'run.cancelled':
      return end({ ...view, status: 'cancelled' }, 'skipped');
  }
}

function toReport(
  event: Extract<AgentEvent, { type: 'tool.approval_required' | 'tool.approval_resolved' }>,
): ReportArgs {
  return { title: event.data.arguments.title, body: event.data.arguments.content };
}

function mark(view: RunView, states: Partial<Record<NodeId, NodeState>>): RunView {
  return {
    ...view,
    nodes: view.nodes.map((node) => ({ ...node, state: states[node.id] ?? node.state })),
  };
}

function end(view: RunView, state: NodeState): RunView {
  return {
    ...view,
    approval: null,
    nodes: view.nodes.map((node) => (node.state === 'active' ? { ...node, state } : node)),
  };
}
