// 时间线的钟。投影不碰时间，只有显示「进行中」的那一行读它。这个文件是现成的，练习里不用改。

// region clock
export type Clock = {
  now: () => number;
  subscribe: (listener: () => void) => () => void;
};

/** 手动拨的钟：示例页和判题用它，时间走不走由按钮决定 */
export function manualClock(startMs: number): Clock & { set: (nowMs: number) => void } {
  let current = startMs;
  const listeners = new Set<() => void>();
  return {
    now: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set: (nowMs) => {
      current = nowMs;
      for (const listener of listeners) listener();
    },
  };
}
// endregion clock

// region server-clock
/**
 * 跟着服务器走的钟：记下收到事件那一刻的服务器时间，之后加上本机经过的时间。
 * performance.now() 不受用户改系统时间的影响，只用来量「过了多久」。
 */
export function serverClock(
  eventAtMs: number,
  monotonic: () => number = () => performance.now(),
): Clock {
  const receivedAt = monotonic();
  const read = () => eventAtMs + (monotonic() - receivedAt);
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  // now 是 useSyncExternalStore 的快照：它一变就要通知全部订阅者，没有通知就不能变
  let current = eventAtMs;
  function tick() {
    current = read();
    for (const listener of listeners) listener();
  }
  return {
    now: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        // 没有人订阅时表是停的，先对一次。React 订阅之后会再读一次快照，发现变了就重新渲染
        current = read();
        timer = setInterval(tick, 1000);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) clearInterval(timer);
      };
    },
  };
}
// endregion server-clock
