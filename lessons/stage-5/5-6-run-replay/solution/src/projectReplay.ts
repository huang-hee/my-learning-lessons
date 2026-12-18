import type { ReplayEntry, RunEvent } from './events.ts';

type Status = '未开始' | '运行中' | '等待确认' | '已完成' | '失败' | '已取消';
type Tool = {
  name: string;
  phase: string;
  arguments?: unknown;
  result?: unknown;
  error?: string;
};

type ReplayFrame = {
  status: Status;
  messages: Map<string, string>;
  tools: Map<string, Tool>;
  summary: string;
  visible: ReplayEntry[];
};

function emptyFrame(): ReplayFrame {
  return { status: '未开始', messages: new Map(), tools: new Map(), summary: '', visible: [] };
}

// #region project
export function projectReplay(timeline: readonly ReplayEntry[], positionMs: number): ReplayFrame {
  const frame = emptyFrame();
  for (const entry of timeline) {
    if (entry.offsetMs > positionMs) break;
    frame.visible.push(entry);
    applyEvent(frame, entry.event);
  }
  if (frame.status === '已完成' || frame.status === '失败' || frame.status === '已取消') {
    for (const tool of frame.tools.values()) {
      if (tool.phase !== '工具完成' && tool.phase !== '工具失败') tool.phase = '已中断';
    }
  }
  return frame;
}
// #endregion project

// #region apply
function applyEvent(frame: ReplayFrame, event: RunEvent): void {
  switch (event.type) {
    case 'run.started':
      frame.status = '运行中';
      break;
    case 'message.delta': {
      const { message_id: id, delta } = event.data;
      frame.messages.set(id, (frame.messages.get(id) ?? '') + delta);
      break;
    }
    case 'message.completed':
      frame.messages.set(event.data.message_id, event.data.content);
      break;
    case 'run.completed':
      frame.status = '已完成';
      frame.summary = event.data.output;
      break;
    case 'run.failed':
      frame.status = '失败';
      frame.summary = event.data.error.message;
      break;
    case 'run.cancelled':
      frame.status = '已取消';
      break;
    default:
      applyToolEvent(frame, event);
  }
}
// #endregion apply

// #region tools
type ToolEvent = Extract<RunEvent, { type: `tool.${string}` }>;

function applyToolEvent(frame: ReplayFrame, event: ToolEvent): void {
  const id = event.data.call_id;
  const previous = frame.tools.get(id) ?? { name: id, phase: '请求工具' };

  switch (event.type) {
    case 'tool.requested':
    case 'tool.approval_required': {
      const needsApproval = event.type === 'tool.approval_required';
      if (needsApproval) frame.status = '等待确认';
      frame.tools.set(id, {
        name: event.data.name,
        phase: needsApproval ? '等待确认' : '请求工具',
        arguments: event.data.arguments,
      });
      break;
    }
    case 'tool.approval_resolved':
      frame.status = '运行中';
      frame.tools.set(id, {
        ...previous,
        phase: event.data.decision === 'approve' ? '已确认' : '已拒绝',
        arguments: event.data.arguments,
      });
      break;
    case 'tool.completed':
      frame.tools.set(id, { ...previous, phase: '工具完成', result: event.data.result });
      break;
    case 'tool.failed':
      frame.tools.set(id, { ...previous, phase: '工具失败', error: event.data.error.message });
      break;
  }
}
// #endregion tools
