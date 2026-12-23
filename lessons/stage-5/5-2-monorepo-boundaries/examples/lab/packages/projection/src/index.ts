import type { RunEvent } from '@desk/contracts';
import { statusOf } from './status.js';

export interface RunView {
  through: number;
  text: string;
  status: '生成中' | '等待确认' | '已完成';
}

export function project(events: readonly RunEvent[]): RunView {
  const view: RunView = { through: 0, text: '', status: '生成中' };
  for (const event of events) {
    if (event.seq <= view.through) continue;
    view.through = event.seq;
    if (event.type === 'message.delta') view.text += event.delta;
    view.status = statusOf(event);
  }
  return view;
}
