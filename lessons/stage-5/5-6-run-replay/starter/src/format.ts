// 事件名称和时间的写法。这个文件是现成的，练习里不用改。
import type { AgentEvent } from './events.ts';

export const eventLabels: Record<AgentEvent['type'], string> = {
  'run.started': '开始执行',
  'message.delta': '收到回复片段',
  'message.completed': '回复完成',
  'tool.requested': '请求工具',
  'tool.approval_required': '等待人工确认',
  'tool.approval_resolved': '收到人工决定',
  'tool.completed': '记录工具结果',
  'tool.failed': '工具失败',
  'run.completed': '执行完成',
  'run.failed': '执行失败',
  'run.cancelled': '执行取消',
};

/** 02:05.3；满一小时写成 2:00:05.3 */
export function formatOffset(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const seconds = Math.floor(tenths / 10);
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const clock = `${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}.${tenths % 10}`;
  return hours > 0 ? `${hours}:${clock}` : clock;
}

/** 等了多久：2 小时 5 分、3 分 20 秒、4.5 秒 */
export function formatWait(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds >= 3600) {
    return `${Math.floor(seconds / 3600)} 小时 ${Math.floor((seconds % 3600) / 60)} 分`;
  }
  if (seconds >= 60) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${(ms / 1000).toFixed(1)} 秒`;
}
