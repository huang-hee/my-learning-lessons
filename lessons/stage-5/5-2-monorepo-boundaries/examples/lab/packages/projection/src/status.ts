import type { RunEvent } from '@desk/contracts';

export function statusOf(event: RunEvent) {
  if (event.type === 'run.completed') return '已完成';
  return event.type === 'tool.approval_required' ? '等待确认' : '生成中';
}
