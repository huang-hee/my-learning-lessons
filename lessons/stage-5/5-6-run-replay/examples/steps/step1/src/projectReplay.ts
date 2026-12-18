import type { ReplayEntry } from './events.ts';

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

export function projectReplay(timeline: readonly ReplayEntry[], positionMs: number): ReplayFrame {
  const frame = emptyFrame();
  frame.visible = timeline.filter(({ offsetMs }) => offsetMs <= positionMs);
  return frame;
}
