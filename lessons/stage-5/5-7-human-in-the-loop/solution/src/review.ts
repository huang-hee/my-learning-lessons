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

// #region body
type Prepared = { body: ApprovalBody } | { error: string };

export function buildApproval(decision: Decision, draft: Note): Prepared {
  if (decision === 'reject') return { body: { decision } };

  const titleLength = Array.from(draft.title).length;
  if (!draft.title.trim() || titleLength > 100) {
    return { error: '标题需要 1～100 个字符，且不能只包含空白。' };
  }
  const contentLength = Array.from(draft.content).length;
  if (!draft.content.trim() || contentLength > 2000) {
    return { error: '正文需要 1～2000 个字符，且不能只包含空白。' };
  }
  return { body: { decision, arguments: { ...draft } } };
}
// #endregion body

// #region pending
export async function submitOnce<T>(
  active: Set<string>,
  key: string,
  send: () => Promise<T>,
): Promise<T | undefined> {
  if (active.has(key)) return undefined;
  active.add(key);
  try {
    return await send();
  } finally {
    active.delete(key);
  }
}
// #endregion pending
