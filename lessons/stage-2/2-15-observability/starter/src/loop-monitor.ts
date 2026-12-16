// 来自 2.2 的参考答案，原样带过来。这个文件是现成的，练习里不用改。
// 事件循环监控：量出主线程被占住了多久，超过阈值时上报；后面 2.15、2.16 接到指标和诊断上。

// region imports
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
// endregion imports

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

// region create
// region signature
export function createLoopMonitor({
  resolutionMs = 10,
  thresholdMs,
  onBlocked,
}: LoopMonitorOptions): LoopMonitor {
  // endregion signature
  // region histogram
  const histogram = monitorEventLoopDelay({ resolution: resolutionMs });
  histogram.enable();
  let lastUtilization = performance.eventLoopUtilization();
  // endregion histogram

  // region detect
  // 自己的定时器：本该在 expected 执行，实际晚了多少，主线程就被占了大约多少
  let expected = performance.now() + resolutionMs;
  const timer = setInterval(() => {
    const now = performance.now();
    const lateMs = now - expected;
    expected = now + resolutionMs;
    if (lateMs >= thresholdMs) onBlocked?.({ durationMs: lateMs, at: Date.now() });
  }, resolutionMs);
  timer.unref(); // 监控不该让进程无法退出
  // endregion detect

  return {
    // region snapshot
    snapshot() {
      // 直方图的读数是纳秒，而且包含采样间隔本身（空闲时约等于 resolutionMs），减掉才是多等的时间
      const toMs = (ns: number) => Math.max(0, ns / 1e6 - resolutionMs);
      const now = performance.eventLoopUtilization();
      const { utilization } = performance.eventLoopUtilization(now, lastUtilization);
      lastUtilization = now;
      const result =
        histogram.count === 0
          ? { meanMs: 0, p99Ms: 0, maxMs: 0, utilization }
          : {
              meanMs: toMs(histogram.mean),
              p99Ms: toMs(histogram.percentile(99)),
              maxMs: toMs(histogram.max),
              utilization,
            };
      histogram.reset();
      return result;
    },
    // endregion snapshot
    // region stop
    stop() {
      clearInterval(timer);
      histogram.disable();
    },
    // endregion stop
  };
}
// endregion create
