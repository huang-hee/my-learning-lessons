// 「动手写」第 2 步改完时的样子：模型要调用需要确认的工具，用户批准后由 Agent 服务执行
import type { EventType, Hop } from './vocabulary.ts';

/** 一个任务事件：先写入数据库，再推送给界面 */
function publish(event: EventType, note?: string): Hop[] {
  return [
    { from: 'agent', to: 'store', carries: 'event', event, note },
    { from: 'agent', to: 'web', carries: 'event', event, note },
  ];
}

// region ask
const ask: Hop[] = [
  { from: 'user', to: 'web', carries: 'input', note: '把购物清单记成笔记' },
  { from: 'web', to: 'agent', carries: 'start-run', note: 'POST /v1/runs' },
  ...publish('run.started'),
  { from: 'agent', to: 'model', carries: 'model-request', note: '第 1 次' },
  { from: 'model', to: 'agent', carries: 'model-reply', note: '调用 save_note' },
];
// endregion ask

// region approval
const approval: Hop[] = [
  ...publish('tool.requested', 'save_note'),
  ...publish('tool.approval_required'),
  { from: 'web', to: 'user', carries: 'display', note: '确认卡片' },
  { from: 'user', to: 'web', carries: 'decision', note: '批准' },
  { from: 'web', to: 'agent', carries: 'approval', note: 'POST /v1/runs/…/approvals/…' },
  ...publish('tool.approval_resolved'),
  { from: 'agent', to: 'tools', carries: 'tool-call', note: 'save_note' },
  { from: 'tools', to: 'agent', carries: 'tool-result', note: 'note_id' },
  ...publish('tool.completed'),
];
// endregion approval

// region answer
const answer: Hop[] = [
  { from: 'agent', to: 'model', carries: 'model-request', note: '第 2 次，带上工具结果' },
  { from: 'model', to: 'agent', carries: 'model-reply', note: '已保存' },
  ...publish('message.delta'),
  ...publish('message.completed'),
  ...publish('run.completed'),
  { from: 'web', to: 'user', carries: 'display', note: '已保存' },
];
// endregion answer

// region pipeline
export const pipeline: Hop[] = [...ask, ...approval, ...answer];
// endregion pipeline
