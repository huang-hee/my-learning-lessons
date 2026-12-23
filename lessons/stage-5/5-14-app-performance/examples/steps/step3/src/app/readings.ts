// 本页读数用到的浏览器接口。这个文件是现成的，练习里不用改。

export type Interaction = {
  total: number;
  waiting: number;
  processing: number;
  presenting: number;
};

// region observe
type EventTiming = PerformanceEntry & {
  processingStart: number;
  processingEnd: number;
  interactionId: number;
};

export function watchMainThread() {
  const tasks: number[] = [];
  const events: EventTiming[] = [];

  const observers = [
    watch('longtask', {}, (entry) => tasks.push(entry.duration)),
    // 默认只报 104 毫秒以上的，16 是允许的最小值
    watch('event', { durationThreshold: 16 }, (entry) => {
      events.push(entry as EventTiming);
      if (events.length > 200) events.shift();
    }),
  ];

  return {
    read: () => ({
      longTasks: tasks.length,
      longest: Math.max(0, ...tasks),
      /** 每个长任务超过 50 毫秒的部分加起来 */
      blocking: tasks.reduce((sum, duration) => sum + duration - 50, 0),
      interaction: lastInteraction(events),
    }),
    reset() {
      tasks.length = 0;
      events.length = 0;
    },
    stop: () => observers.forEach((observer) => observer?.disconnect()),
  };
}
// endregion observe

// region parts
/** 最近一次点击或按键，从按下到画出下一帧，分成三段 */
function lastInteraction(events: readonly EventTiming[]): Interaction | undefined {
  const last = events.findLast((event) => event.interactionId > 0);
  if (!last) return undefined;
  const painted = last.startTime + last.duration;
  // 一次按键有 keydown、input、keyup 几个事件，React 的渲染发生在 input 里。
  // 画在同一帧的算一起，否则 input 里的时间会被当成「呈现」。duration 精确到 8 毫秒
  const same = events.filter((event) => Math.abs(event.startTime + event.duration - painted) <= 8);
  const start = Math.min(...same.map((event) => event.processingStart));
  const end = Math.max(...same.map((event) => event.processingEnd));
  return {
    total: last.duration,
    waiting: start - last.startTime,
    processing: end - start,
    presenting: Math.max(0, painted - end),
  };
}
// endregion parts

function watch(type: string, options: object, onEntry: (entry: PerformanceEntry) => void) {
  // Safari 和 jsdom 不支持其中几种，跳过就好
  if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) return;
  const observer = new PerformanceObserver((list) => list.getEntries().forEach(onEntry));
  observer.observe({ type, ...options });
  return observer;
}
