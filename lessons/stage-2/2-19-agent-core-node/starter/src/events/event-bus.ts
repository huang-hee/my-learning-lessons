/* eslint-disable @typescript-eslint/no-unused-vars -- 起始代码保留了完整的参数，实现时会用到 */
import type { RunEvent } from '../store/events.ts';
import { todo } from '../todo.ts';

export type EventListener = (event: RunEvent) => void;

/*
 * 第 3 步 事件流：进程内的事件总线
 *
 * 每个任务一组订阅者。事件写入数据库后 publish，事件流连接 subscribe。
 * 它只负责通知在线的连接，不保存事件；错过的事件由连接自己查库补发。
 */
export class EventBus {
  /** 返回取消订阅的函数，连接关闭时调用。这个函数要能重复调用，而且不能误删之后新建的订阅。 */
  subscribe(runId: string, listener: EventListener): () => void {
    return todo(3, '实现 events/event-bus.ts 的 subscribe');
  }

  publish(event: RunEvent): void {
    todo(3, '实现 events/event-bus.ts 的 publish');
  }
}
