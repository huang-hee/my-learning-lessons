import type { RunEvent } from '../store/events.ts';

export type EventListener = (event: RunEvent) => void;

// region 事件总线
/**
 * 进程内的发布订阅：每个任务一组订阅者，事件流连接订阅，事件写入数据库后发布。
 * 只负责「把刚写入的事件通知给在线的连接」，不保存事件；错过的事件由连接自己查库补发。
 */
export class EventBus {
  private readonly listeners = new Map<string, Set<EventListener>>();

  /**
   * 返回取消订阅的函数，连接关闭时必须调用，否则订阅者会一直留在内存里。
   * 这个函数可以重复调用：连接因终态事件主动关闭后，'close' 事件还会再调一次。
   */
  subscribe(runId: string, listener: EventListener): () => void {
    let set = this.listeners.get(runId);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(runId, set);
    }
    set.add(listener);

    return () => {
      set.delete(listener);
      // 只删自己这一组：重复调用时，这个任务可能已经有了新建的另一组订阅者，不能把它们删掉
      if (set.size === 0 && this.listeners.get(runId) === set) this.listeners.delete(runId);
    };
  }

  publish(event: RunEvent): void {
    for (const listener of this.listeners.get(event.runId) ?? []) listener(event);
  }
}
// endregion 事件总线
