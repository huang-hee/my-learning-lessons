/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的变量只为用 inspect.ts 查看类型 */
// switch 的每个分支里，event 被收窄成哪些成员。
// 运行：node examples/inspect.ts examples/types/switch-narrowing.ts

import type { AgentEvent } from '../../solution/src/events.ts';

// region walk
export function walk(event: AgentEvent): void {
  const before = event; // 看类型
  switch (event.type) {
    case 'message.delta': {
      const delta = event; // 看类型
      break;
    }
    case 'run.completed':
    case 'run.failed':
    case 'run.cancelled': {
      const finished = event; // 看类型
      break;
    }
    default: {
      const others = event; // 看类型
      if (others.type === 'tool.requested' || others.type === 'tool.completed') return;
      const left = others; // 看类型
    }
  }
}
// endregion walk
