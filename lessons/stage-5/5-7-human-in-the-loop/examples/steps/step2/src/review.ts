// region imports
import type { Fields, Review } from './contracts.ts';
import type { AgentEvent } from './events.ts';
import type { ApprovalStatus } from './model.ts';
import { buildTimeline } from './timeline.ts';
// endregion imports

// region status
type Resolved = Extract<AgentEvent, { type: 'tool.approval_resolved' }>;

/** 5.5 的投影只说「拒绝」。到期也是一种拒绝，看决定事件才分得出来 */
function statusOf(status: ApprovalStatus, resolved: Resolved | undefined): Review['status'] {
  return status === 'rejected' && resolved?.data.reason === 'expired' ? 'expired' : status;
}
// endregion status

// region projection
/** 一个任务里的每次人工确认，按请求的先后排列 */
export function readReviews(runId: string, events: readonly AgentEvent[]): Review[] {
  const run = buildTimeline(runId, events);
  // 投影停在缺口前，缺口后面的事件不能拿来下结论
  const known = events
    .filter((event) => event.run_id === runId && event.seq <= run.lastSeq)
    .toSorted((left, right) => left.seq - right.seq);
  return run.tools.flatMap((tool): Review[] => {
    const approval = tool.approvals.at(-1);
    const required = known.find((event) => event.seq === approval?.seq);
    if (!approval || required?.type !== 'tool.approval_required') return [];
    // 决定只采用第一次的，后来的不看
    const resolved = known
      .filter((event) => event.type === 'tool.approval_resolved')
      .find((event) => event.data.call_id === tool.callId);
    const { arguments: original, expires_at: expiresAt } = required.data;
    return [
      {
        key: { run_id: runId, call_id: tool.callId },
        toolName: tool.name,
        original: original as Fields,
        final: approval.status === 'approved' ? (tool.arguments as Fields) : null,
        status: statusOf(approval.status, resolved),
        expiresAtMs: expiresAt ? Date.parse(expiresAt) : null,
        tool: tool.status,
        error: tool.error?.message ?? null,
        run: run.status,
      },
    ];
  });
}
// endregion projection

// region queue
/** 等着处理的排前面，先到期的先处理；已经有结果的放后面 */
export function sortQueue(reviews: readonly Review[]): Review[] {
  const rank = (review: Review) =>
    review.status === 'waiting_approval' ? (review.expiresAtMs ?? Number.MAX_VALUE) : Infinity;
  return reviews.toSorted((left, right) => {
    const [a, b] = [rank(left), rank(right)];
    return a === b ? 0 : a - b;
  });
}
// endregion queue
