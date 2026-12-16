// 事件循环监控：量出主线程被占住了多久，超过阈值时上报；后面 2.15、2.16 接到指标和诊断上。

// region types
export interface LoopMonitorOptions {
  /** 采样间隔，毫秒，默认 10 */
  resolutionMs?: number;
  /** 一次延迟达到这个毫秒数就算阻塞 */
  thresholdMs: number;
  /** 发现一次阻塞时调用；一次阻塞只调用一次 */
  onBlocked?: (event: BlockedEvent) => void;
}

export interface BlockedEvent {
  /** 主线程大约被占住了多少毫秒 */
  durationMs: number;
  /** 发现时的时间戳（Date.now()） */
  at: number;
}

/** 从上一次 snapshot()（或创建监控）到现在的统计，单位毫秒 */
export interface LoopSnapshot {
  meanMs: number;
  p99Ms: number;
  maxMs: number;
  /** 事件循环利用率：0 到 1，这段时间里有多大比例在执行代码而不是在等 */
  utilization: number;
}

export interface LoopMonitor {
  /** 读出统计并重新计数 */
  snapshot(): LoopSnapshot;
  /** 停止监控：不再上报，不再采样 */
  stop(): void;
}
// endregion types

// region starter
// 起始版本：什么都不量，快照全是 0，也不会上报
export function createLoopMonitor(options: LoopMonitorOptions): LoopMonitor {
  void options;
  return {
    snapshot: () => ({ meanMs: 0, p99Ms: 0, maxMs: 0, utilization: 0 }),
    stop: () => {},
  };
}
// endregion starter
