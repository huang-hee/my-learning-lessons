import type { LogEntry, NodeId, RunView } from './contracts.ts';

const workflow: { id: NodeId; title: string }[] = [
  { id: 'ask', title: '检索制度' },
  { id: 'review', title: '人工确认' },
  { id: 'save', title: '生成报告' },
];

export function initialView(): RunView {
  return {
    status: 'idle',
    answer: '',
    citations: [],
    approval: null,
    report: null,
    issue: '',
    phase: null,
    nodes: workflow.map((node) => ({ ...node, state: 'ready' })),
  };
}

export function project(runId: string, entries: readonly LogEntry[], cutoff = Infinity): RunView {
  const view = initialView();
  const ordered = entries
    .filter(({ event }) => event.run_id === runId && event.seq <= cutoff)
    .sort((a, b) => a.event.seq - b.event.seq);

  function updateNode(id: NodeId, state: RunView['nodes'][number]['state']) {
    const node = view.nodes.find((node) => node.id === id);
    if (node) node.state = state;
    if (state === 'active') view.phase = id;
    else if (view.phase === id) view.phase = null;
  }

  let next = 1;
  let refused = false;
  let currentCallId: string | undefined;
  let approved: RunView['report'] = null;

  for (const { event, evidence, refusal } of ordered) {
    if (event.seq < next) continue;
    if (event.seq !== next) break;
    next++;
    switch (event.type) {
      case 'run.started':
        view.status = 'running';
        updateNode('ask', 'active');
        break;
      case 'message.completed':
        refused = refusal !== undefined;
        view.answer = refused ? '' : event.data.content;
        view.issue = refusal ?? '';
        view.citations = refused ? [] : (evidence ?? []);
        updateNode('ask', 'done');
        break;
      case 'tool.requested':
        currentCallId = event.data.call_id;
        updateNode('review', 'active');
        break;
      case 'tool.approval_required':
        view.status = 'waiting_approval';
        view.approval = {
          callId: event.data.call_id,
          args: { title: event.data.arguments.title, body: event.data.arguments.content },
        };
        break;
      case 'tool.approval_resolved':
        if (view.approval?.callId !== event.data.call_id) break;
        view.status = 'running';
        view.approval = null;
        updateNode('review', 'done');
        if (event.data.decision === 'approve') {
          approved = {
            title: event.data.arguments.title,
            body: event.data.arguments.content,
          };
          updateNode('save', 'active');
        }
        break;
      case 'tool.completed':
        if (currentCallId !== event.data.call_id || !approved) break;
        view.report = approved;
        currentCallId = undefined;
        approved = null;
        updateNode('save', 'done');
        break;
      case 'tool.failed':
        if (currentCallId !== event.data.call_id) break;
        currentCallId = undefined;
        approved = null;
        if (view.phase === 'review') updateNode('review', 'failed');
        updateNode('save', event.data.error.code === 'tool_rejected' ? 'skipped' : 'failed');
        view.issue = event.data.error.message;
        break;
      case 'run.completed':
        view.status = 'completed';
        if (refused) {
          updateNode('review', 'skipped');
          updateNode('save', 'skipped');
        }
        view.phase = null;
        return view;
      case 'run.failed':
      case 'run.cancelled':
        view.status = event.type === 'run.failed' ? 'failed' : 'cancelled';
        if (event.type === 'run.failed') view.issue = event.data.error.message;
        if (view.phase) {
          updateNode(view.phase, event.type === 'run.failed' ? 'failed' : 'skipped');
        }
        view.approval = null;
        view.phase = null;
        return view;
    }
  }

  return view;
}
