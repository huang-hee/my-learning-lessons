// 状态对应的文字。这个文件是现成的，练习里不用改。
import type { ApprovalStatus, RunTimeline, ToolSpan } from './model.ts';

export const runLabels: Record<RunTimeline['status'], string> = {
  queued: '等待开始',
  running: '执行中',
  waiting_approval: '等待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  unknown: '状态未知',
};

export const approvalLabels: Record<ApprovalStatus, string> = {
  waiting_approval: '等待确认',
  approved: '已同意',
  rejected: '已拒绝',
  invalidated: '已失效',
  unknown: '状态未知',
};

/** 批准之后到有结果之前都是「执行中」；被拒绝的调用由 tool.failed 收尾，但它不是出错 */
export function toolLabel(tool: ToolSpan): string {
  switch (tool.status) {
    case 'requested':
    case 'approved':
      return '执行中';
    case 'waiting_approval':
      return '等待确认';
    case 'rejected':
      return '已拒绝';
    case 'completed':
      return '已完成';
    case 'failed':
      return tool.error?.code === 'tool_rejected' ? '已拒绝' : '失败';
    case 'interrupted':
      return '已中断';
    case 'unknown':
      return '状态未知';
  }
}

export function formatMs(ms: number): string {
  if (ms < 10_000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} 秒`;
  return `${Math.floor(ms / 60_000)} 分 ${Math.floor((ms % 60_000) / 1000)} 秒`;
}
