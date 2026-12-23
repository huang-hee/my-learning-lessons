import type { Fields, Review } from './contracts.ts';
import type { AgentEvent } from './events.ts';

const ended: Partial<Record<AgentEvent['type'], Review['run']>> = {
  'run.completed': 'completed',
  'run.failed': 'failed',
  'run.cancelled': 'cancelled',
};

export function readReviews(runId: string, events: readonly AgentEvent[]): Review[] {
  const bySeq = new Map<number, AgentEvent>();
  for (const event of events) {
    if (event.run_id === runId && !bySeq.has(event.seq)) bySeq.set(event.seq, event);
  }

  const reviews = new Map<string, Review>();
  let run: Review['run'] = 'running';
  let seq = 1;
  for (let event = bySeq.get(seq); event && !isOver(run); event = bySeq.get(++seq)) {
    run = ended[event.type] ?? run;
    if (!('call_id' in event.data)) continue;
    const id = event.data.call_id;
    const review = reviews.get(id);
    const open = review?.status === 'waiting_approval';
    if (event.type === 'tool.approval_required' && !review) {
      const { name, arguments: args, expires_at: expires } = event.data;
      reviews.set(id, {
        key: { run_id: runId, call_id: id },
        toolName: name,
        original: args as Fields,
        final: null,
        status: 'waiting_approval',
        expiresAtMs: expires === undefined ? null : Date.parse(expires),
        tool: 'waiting_approval',
        error: null,
        run,
      });
    } else if (event.type === 'tool.approval_resolved' && open) {
      const agreed = event.data.decision === 'approve';
      reviews.set(id, {
        ...review,
        status: agreed ? 'approved' : event.data.reason === 'expired' ? 'expired' : 'rejected',
        tool: agreed ? 'approved' : 'rejected',
        final: agreed ? (event.data.arguments as Fields) : null,
      });
    } else if (event.type === 'tool.completed' && review && !open) {
      reviews.set(id, { ...review, tool: 'completed' });
    } else if (event.type === 'tool.failed' && review && !open) {
      reviews.set(id, { ...review, tool: 'failed', error: event.data.error.message });
    }
  }

  const missing = !isOver(run) && [...bySeq.keys()].some((other) => other > seq);
  return [...reviews.values()].map((review) => {
    if (review.status !== 'waiting_approval') return { ...review, run };
    if (missing) return { ...review, run: 'unknown', status: 'unknown', tool: 'unknown' };
    return isOver(run) ? { ...review, run, status: 'invalidated', tool: 'interrupted' } : review;
  });
}

function isOver(run: Review['run']): boolean {
  return run === 'completed' || run === 'failed' || run === 'cancelled';
}

export function sortQueue(reviews: readonly Review[]): Review[] {
  const waiting = reviews.filter((review) => review.status === 'waiting_approval');
  const timed = waiting
    .flatMap((review) => (review.expiresAtMs === null ? [] : [{ review, at: review.expiresAtMs }]))
    .sort((left, right) => left.at - right.at)
    .map(({ review }) => review);
  return [
    ...timed,
    ...waiting.filter((review) => review.expiresAtMs === null),
    ...reviews.filter((review) => review.status !== 'waiting_approval'),
  ];
}
