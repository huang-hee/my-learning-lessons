import type { AgentEvent, ApprovalBody, Decision, Note, Review } from './contracts.ts';

export function readReview(runId: string, events: readonly AgentEvent[]): Review | undefined {
  const initial = events.find(
    (event) => event.run_id === runId && event.type === 'tool.approval_required',
  );
  if (initial?.type !== 'tool.approval_required') return undefined;
  return {
    key: { run_id: runId, call_id: initial.data.call_id },
    original: initial.data.arguments,
    status: 'waiting_approval',
  };
}

type Prepared = { body: ApprovalBody } | { error: string };

export function buildApproval(decision: Decision, draft: Note): Prepared {
  void decision;
  void draft;
  return { error: '审批请求尚未接线。' };
}

export function submitOnce<T>(
  active: Set<string>,
  key: string,
  send: () => Promise<T>,
): Promise<T | undefined> {
  void active;
  void key;
  void send;
  return Promise.resolve(undefined);
}
