// 一次任务的全链路：用户让 Agent 保存一条笔记，批准后执行，回复期间界面断线又重连
import type { EventType, Hop } from './vocabulary.ts';

/** 一个任务事件：先写入数据库，再推送给界面 */
function publish(event: EventType, note?: string): Hop[] {
  return [
    { from: 'agent', to: 'store', carries: 'event', event, note },
    { from: 'agent', to: 'web', carries: 'event', event, note },
  ];
}

// region store-replay
/** 界面断线时：事件照样写入数据库，只是推送不出去 */
function storeOnly(event: EventType, note?: string): Hop {
  return { from: 'agent', to: 'store', carries: 'event', event, note };
}

/** 重连后补发：从数据库读出界面没收到的事件，再推送 */
function replay(event: EventType, note?: string): Hop[] {
  return [
    { from: 'store', to: 'agent', carries: 'event', event, note },
    { from: 'agent', to: 'web', carries: 'event', event, note },
  ];
}
// endregion store-replay

const ask: Hop[] = [
  { from: 'user', to: 'web', carries: 'input', note: '把购物清单记成笔记' },
  { from: 'web', to: 'agent', carries: 'start-run', note: 'POST /v1/runs' },
  ...publish('run.started'),
  { from: 'agent', to: 'model', carries: 'model-request', note: '第 1 次' },
  { from: 'model', to: 'agent', carries: 'model-reply', note: '调用 save_note' },
];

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

// region answer
const answer: Hop[] = [
  // 收到 tool.completed（序号 5）之后界面断线了，服务照常往下执行
  { from: 'agent', to: 'model', carries: 'model-request', note: '第 2 次，带上工具结果' },
  { from: 'model', to: 'agent', carries: 'model-reply', note: '已保存' },
  storeOnly('message.delta'),
  storeOnly('message.completed'),
  storeOnly('run.completed'),
  { from: 'web', to: 'agent', carries: 'reconnect', note: 'Last-Event-ID: 5' },
  ...replay('message.delta'),
  ...replay('message.completed'),
  ...replay('run.completed'),
  { from: 'web', to: 'user', carries: 'display', note: '已保存' },
];
// endregion answer

export const pipeline: Hop[] = [...ask, ...approval, ...answer];
