/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { Database } from '../db/database.ts';
import type { EventType, RunEvent } from '../store/events.ts';
import type { RunOutcome } from '../store/runs.ts';
import { todo } from '../todo.ts';
import type { EventBus } from './event-bus.ts';

/*
 * 第 3 步 事件流：任务事件的唯一写入口
 *
 * 所有事件都经过这里，要保证两件事：
 * 1. 先落库再推送：在事务里写入事件（store/events.ts 的 insertEvent），提交之后才 bus.publish。
 * 2. 终态只有一个：任务结束后不再接受任何事件；终态和终态事件在同一个事务里写入。
 * 这些方法自己开事务、提交后才发布；不要在别人的事务里调用它们，否则事件会在外层提交前就发布出去。
 */
export class RunEvents {
  private readonly db: Database;
  private readonly bus: EventBus;

  constructor(db: Database, bus: EventBus) {
    this.db = db;
    this.bus = bus;
  }

  /**
   * 追加一个非终态事件。任务已经结束时什么都不写，返回 undefined。
   * alsoWrite 在同一个事务里执行，用于让状态变化和对应的事件一起提交。
   */
  append(
    runId: string,
    type: EventType,
    data: Record<string, unknown>,
    alsoWrite?: () => void,
  ): RunEvent | undefined {
    return todo(3, '实现 events/run-events.ts 的 append');
  }

  /** queued → running 并写入 run.started；任务已被取消时返回 false。 */
  markStarted(runId: string): boolean {
    return todo(3, '实现 events/run-events.ts 的 markStarted');
  }

  /**
   * 写入终态和终态事件（run.completed / run.failed / run.cancelled）；任务已经结束时返回 false。
   * outcome.truncated 为 true 时，run.completed 带上 truncated: true。
   * alsoWrite 只在终态写成功时、在同一个事务里执行，用于一并收尾相关数据（如未完成的工具调用）。
   */
  finish(runId: string, outcome: RunOutcome, alsoWrite?: () => void): boolean {
    return todo(3, '实现 events/run-events.ts 的 finish');
  }
}
