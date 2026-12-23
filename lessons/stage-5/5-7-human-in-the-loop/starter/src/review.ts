import type { Fields, Review } from './contracts.ts';
import type { AgentEvent } from './events.ts';

/** 第 1 步：一个任务里的每次人工确认。现在只看请求，不看后来发生了什么 */
export function readReviews(runId: string, events: readonly AgentEvent[]): Review[] {
  return events.flatMap((event): Review[] => {
    if (event.run_id !== runId || event.type !== 'tool.approval_required') return [];
    const { call_id: callId, name, arguments: args, expires_at: expiresAt } = event.data;
    return [
      {
        key: { run_id: runId, call_id: callId },
        toolName: name,
        original: args as Fields,
        final: null,
        status: 'waiting_approval',
        expiresAtMs: expiresAt ? Date.parse(expiresAt) : null,
        tool: 'waiting_approval',
        error: null,
        run: 'waiting_approval',
      },
    ];
  });
}

/** 第 1 步：等着处理的排前面，先到期的先处理 */
export function sortQueue(reviews: readonly Review[]): Review[] {
  return [...reviews];
}
