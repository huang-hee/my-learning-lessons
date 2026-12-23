/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Config } from '../config.ts';
import type { Database } from '../db/database.ts';
import type { RunEvents } from '../events/run-events.ts';
import type { ActiveRuns } from './active-runs.ts';

/** 一次模型请求算一步，单个任务最多 8 步，防止模型反复调用工具停不下来。 */
export const MAX_STEPS = 8;

export interface ExecutorDeps {
  config: Config;
  db: Database;
  events: RunEvents;
  activeRuns: ActiveRuns;
}

/*
 * 第 4 步 执行器
 *
 * start 在后台执行任务，不等待它结束；用 setImmediate 推迟到发起任务的响应发出之后，任务在这之前一直是 queued：
 * 1. activeRuns.start(runId) 登记，拿到取消信号；events.markStarted 返回 false 时（已被取消）直接结束。
 * 2. 用会话里的 user、assistant 消息作为上下文，循环：
 *    - 已经 8 步时任务 failed（max_steps_exceeded）；否则 steps 加 1，用 llm/chat-client.ts 的 streamChat 请求模型，
 *      文字到达时写 message.delta；有文字时写 message.completed 并存一条 assistant 消息。
 *    - 没有工具调用：任务 completed，output 为这次的文字；回复因为长度上限停下时，truncated 一并交给 events.finish。
 *    - 有工具调用：按顺序交给 runner/tool-call.ts 的 processToolCall（第 5 步），把结果加进上下文，进入下一步。
 * 3. 模型请求出错（llm/chat-client.ts 的 ModelError）时任务 failed，错误码取 error.code；
 *    被取消时（signal.aborted）什么都不写，安静地结束；最后 activeRuns.finish(runId)。
 */
export class Executor {
  private readonly deps: ExecutorDeps;

  constructor(deps: ExecutorDeps) {
    this.deps = deps;
  }

  start(runId: string): void {
    // 第 4 步之前任务一直保持 queued
  }
}
