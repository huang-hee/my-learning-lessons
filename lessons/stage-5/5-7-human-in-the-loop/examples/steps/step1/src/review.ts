import type { AgentEvent, ApprovalBody, Decision, Note, Review } from './contracts.ts';

// #region projection
export function readReview(runId: string, events: readonly AgentEvent[]): Review | undefined {
  const stream = events.filter((event) => event.run_id === runId).sort((a, b) => a.seq - b.seq);
  let review: Review | undefined;
  let lastSeq = 0;
  for (const event of stream) {
    if (event.seq <= lastSeq) continue;
    lastSeq = event.seq;
    if (review?.status === 'completed' || review?.status === 'cancelled') break;
    switch (event.type) {
      case 'tool.approval_required':
        review = {
          key: { run_id: runId, call_id: event.data.call_id },
          original: event.data.arguments,
          status: 'waiting_approval',
        };
        break;
      case 'tool.approval_resolved':
        if (review?.status === 'waiting_approval' && review.key.call_id === event.data.call_id) {
          review = {
            ...review,
            final: event.data.arguments,
            decision: event.data.decision,
            status: 'running',
          };
        }
        break;
      case 'run.completed':
      case 'run.cancelled':
        if (review) {
          review = {
            ...review,
            status: event.type === 'run.completed' ? 'completed' : 'cancelled',
          };
        }
    }
  }
  return review;
}
// #endregion projection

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
