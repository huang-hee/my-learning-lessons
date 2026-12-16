/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的变量只为用 inspect.ts 查看类型 */
// 收窄的边界：回调里还算不算数；类型谓词怎么写、会不会撒谎。
// 运行：node examples/inspect.ts examples/types/guards.ts

import type { AgentEvent, MessageDelta } from '../../solution/src/events.ts';

// region closure
/** 把回调存起来，稍后再调用 */
declare function later(callback: () => void): void;

type Run = { status: 'running'; startedAt: number } | { status: 'queued' };

export function report(run: Run): void {
  if (run.status === 'running') {
    later(() => console.log(run.startedAt));
  }
}

export function reportThenReset(run: Run): void {
  if (run.status === 'running') {
    later(() => console.log(run.startedAt));
  }
  run = { status: 'queued' };
}
// endregion closure

// region predicate
function isTerminalBoolean(event: AgentEvent): boolean {
  return event.type === 'run.completed' || event.type === 'run.failed';
}

function isTerminalInferred(event: AgentEvent) {
  return event.type === 'run.completed' || event.type === 'run.failed';
}

export function check(event: AgentEvent): void {
  if (isTerminalBoolean(event)) {
    const annotated = event; // 看类型
  }
  if (isTerminalInferred(event)) {
    const inferred = event; // 看类型
  }
}
// endregion predicate

// region lying-guard
/** 谓词说的是 MessageDelta，函数体判断的却是另一种事件：编译器不检查这一点 */
function isDelta(event: AgentEvent): event is MessageDelta {
  return event.type === 'run.completed';
}

export function readDelta(event: AgentEvent): string {
  return isDelta(event) ? event.data.delta : '';
}
// endregion lying-guard
