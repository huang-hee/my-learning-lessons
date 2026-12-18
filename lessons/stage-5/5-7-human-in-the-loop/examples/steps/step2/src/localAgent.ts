import type { AgentEvent, ApprovalBody, ApprovalKey, Note } from './contracts.ts';

export const evidence = {
  kbId: 'travel',
  docId: 'expense-policy',
  version: 2,
  section: '住宿标准（TRAVEL-07）',
  quote: '住宿每晚最高报销 650 元。',
};

export const runs = [
  {
    id: 'run_travel_review',
    label: '差旅通知草稿',
    original: { title: '差旅住宿标准', content: '住宿每晚最高报销 500 元。' },
  },
  {
    id: 'run_reimbursement_review',
    label: '报销复核说明',
    original: { title: '住宿报销复核', content: '复核住宿上限后补充说明。' },
  },
];

type Reply =
  | { status: 200 }
  | { status: 404; code: 'not_found' }
  | { status: 409; code: 'approval_conflict' | 'run_not_waiting_approval' }
  | { status: 422; code: 'invalid_tool_arguments' };

type EventInput = AgentEvent extends infer Event
  ? Event extends AgentEvent
    ? Pick<Event, 'type' | 'data'>
    : never
  : never;

function validNote(note: Note): boolean {
  const titleLength = Array.from(note.title).length;
  const contentLength = Array.from(note.content).length;
  return titleLength >= 1 && titleLength <= 100 && contentLength >= 1 && contentLength <= 2000;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createAgent(delay = wait) {
  const callId = 'call_save_note';
  const listeners = new Set<() => void>();
  const notes = new Map<string, Note>();
  const eventLog: AgentEvent[] = [];
  let snapshot: readonly AgentEvent[] = [];

  function append(runId: string, event: EventInput) {
    const seq = eventLog.filter((entry) => entry.run_id === runId).length + 1;
    eventLog.push({ ...event, run_id: runId, seq, at: new Date().toISOString() });
  }

  function sync() {
    snapshot = [...eventLog];
    for (const listener of listeners) listener();
  }

  for (const run of runs) {
    append(run.id, {
      type: 'tool.approval_required',
      data: { call_id: callId, name: 'save_note', arguments: run.original },
    });
  }
  sync();

  function finish(runId: string, body: ApprovalBody, final: Note) {
    if (body.decision === 'approve') {
      const noteId = 'note_' + runId.slice(4);
      notes.set(noteId, { ...final });
      append(runId, {
        type: 'tool.completed',
        data: { call_id: callId, result: { note_id: noteId } },
      });
    } else {
      append(runId, {
        type: 'tool.failed',
        data: { call_id: callId, error: { code: 'tool_rejected', message: '审核人拒绝保存。' } },
      });
    }
    append(runId, {
      type: 'run.completed',
      data: { output: body.decision === 'approve' ? '笔记已保存。' : '已跳过保存。' },
    });
  }

  // #region commit
  function commit(key: ApprovalKey, body: ApprovalBody, remote = false): Reply {
    const run = runs.find((candidate) => candidate.id === key.run_id);
    if (!run || key.call_id !== callId) return { status: 404, code: 'not_found' };

    const stream = eventLog.filter((event) => event.run_id === key.run_id);
    const previous = stream.find((event) => event.type === 'tool.approval_resolved');
    if (previous) {
      return previous.data.decision === body.decision
        ? { status: 200 }
        : { status: 409, code: 'approval_conflict' };
    }
    if (stream.some((event) => event.type === 'run.cancelled')) {
      return { status: 409, code: 'run_not_waiting_approval' };
    }
    const final = (body.decision === 'approve' && body.arguments) || run.original;
    if (body.decision === 'approve' && !validNote(final)) {
      return { status: 422, code: 'invalid_tool_arguments' };
    }
    append(run.id, {
      type: 'tool.approval_resolved',
      data: { call_id: callId, decision: body.decision, arguments: { ...final } },
    });
    if (remote) finish(run.id, body, final);
    else
      void delay(450).then(() => {
        finish(run.id, body, final);
        sync();
      });
    return { status: 200 };
  }
  // #endregion commit

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync,
    getNote: (id: string) => notes.get(id),
    async approve(key: ApprovalKey, body: ApprovalBody) {
      await delay(550);
      const reply = commit(key, body);
      sync();
      return reply;
    },
    otherReviewerReject(key: ApprovalKey) {
      return commit(key, { decision: 'reject' }, true);
    },
    expire(key: ApprovalKey) {
      if (
        eventLog.some(
          (event) => event.run_id === key.run_id && event.type !== 'tool.approval_required',
        )
      )
        return;
      append(key.run_id, { type: 'run.cancelled', data: {} });
    },
  };
}

export type LocalAgent = ReturnType<typeof createAgent>;
