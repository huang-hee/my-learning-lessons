import { now } from '../clock.ts';
import { transaction, type Database } from '../db/database.ts';
import { insertEvent, type EventType, type RunEvent } from '../store/events.ts';
import { changeStatus, finishRun, getRun, isTerminal, type RunOutcome } from '../store/runs.ts';
import type { EventBus } from './event-bus.ts';

/**
 * 任务事件的唯一写入口。所有事件都经过这里，保证两件事：
 * 1. 先落库再推送：事务提交之后才发布到总线，连接收到的事件一定能在数据库里查到，续传不会丢。
 * 2. 终态只有一个：任务结束后不再接受任何事件，终态事件和状态更新在同一个事务里。
 */
export class RunEvents {
  private readonly db: Database;
  private readonly bus: EventBus;

  constructor(db: Database, bus: EventBus) {
    this.db = db;
    this.bus = bus;
  }

  /**
   * 这里的方法自己开事务、提交后发布事件。在别人的事务里调用时，transaction() 会并入外层，
   * 事件就会在外层提交之前发布出去，破坏「先落库再推送」，所以直接报错。
   */
  private ensureOwnTransaction(): void {
    if (this.db.isTransaction) throw new Error('RunEvents 的方法不能在外层事务里调用');
  }

  // region 追加事件
  /**
   * 追加一个非终态事件。任务已经结束（比如刚被取消）时什么都不写，返回 undefined。
   * alsoWrite 在同一个事务里执行，用于让状态变化和对应的事件一起提交。
   */
  append(
    runId: string,
    type: EventType,
    data: Record<string, unknown>,
    alsoWrite?: () => void,
  ): RunEvent | undefined {
    this.ensureOwnTransaction();
    const event = transaction(this.db, () => {
      if (isTerminal(getRun(this.db, runId).status)) return undefined;
      alsoWrite?.();
      return insertEvent(this.db, runId, type, data, now());
    });
    if (event !== undefined) this.bus.publish(event);
    return event;
  }
  // endregion 追加事件

  /** queued → running 并写入 run.started；任务已被取消时返回 false，执行器不再继续。 */
  markStarted(runId: string): boolean {
    this.ensureOwnTransaction();
    const event = transaction(this.db, () => {
      const at = now();
      if (!changeStatus(this.db, runId, 'queued', 'running', at)) return undefined;
      return insertEvent(this.db, runId, 'run.started', {}, at);
    });
    if (event !== undefined) this.bus.publish(event);
    return event !== undefined;
  }

  // region 写终态
  /**
   * 写入终态和终态事件；任务已经结束时返回 false，不写任何东西。
   * alsoWrite 只在终态写成功时、在同一个事务里执行，用于一并收尾相关数据。
   */
  finish(runId: string, outcome: RunOutcome, alsoWrite?: () => void): boolean {
    this.ensureOwnTransaction();
    const event = transaction(this.db, () => {
      const at = now();
      if (!finishRun(this.db, runId, outcome, at)) return undefined;
      alsoWrite?.();
      return insertEvent(
        this.db,
        runId,
        terminalEventType(outcome),
        terminalEventData(outcome),
        at,
      );
    });
    if (event !== undefined) this.bus.publish(event);
    return event !== undefined;
  }
  // endregion 写终态
}

function terminalEventType(outcome: RunOutcome): EventType {
  switch (outcome.status) {
    case 'completed':
      return 'run.completed';
    case 'failed':
      return 'run.failed';
    case 'cancelled':
      return 'run.cancelled';
  }
}

function terminalEventData(outcome: RunOutcome): Record<string, unknown> {
  switch (outcome.status) {
    case 'completed':
      return {
        output: outcome.output,
        ...(outcome.truncated === true ? { truncated: true } : {}),
      };
    case 'failed':
      return { error: outcome.error };
    case 'cancelled':
      return {};
  }
}
