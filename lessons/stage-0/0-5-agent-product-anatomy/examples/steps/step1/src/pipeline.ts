// 「动手写」第 1 步改完时的样子：中间加上 Agent 服务和数据库
import type { EventType, Hop } from './vocabulary.ts';

// region publish
/** 一个任务事件：先写入数据库，再推送给界面 */
function publish(event: EventType, note?: string): Hop[] {
  return [
    { from: 'agent', to: 'store', carries: 'event', event, note },
    { from: 'agent', to: 'web', carries: 'event', event, note },
  ];
}
// endregion publish

// region pipeline
export const pipeline: Hop[] = [
  { from: 'user', to: 'web', carries: 'input', note: '把购物清单记成笔记' },
  { from: 'web', to: 'agent', carries: 'start-run', note: 'POST /v1/runs' },
  ...publish('run.started'),
  { from: 'agent', to: 'model', carries: 'model-request' },
  { from: 'model', to: 'agent', carries: 'model-reply', note: '一段文字' },
  ...publish('message.delta'),
  ...publish('message.completed'),
  ...publish('run.completed'),
  { from: 'web', to: 'user', carries: 'display', note: '逐字显示' },
];
// endregion pipeline
