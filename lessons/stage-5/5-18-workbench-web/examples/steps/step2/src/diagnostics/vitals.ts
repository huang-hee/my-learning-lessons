// 首屏、交互和布局位移三项指标，页面隐藏时报一次。练习里不用改。
// 这是为了看清原理的简化版，项目里用 web-vitals。

type Shift = PerformanceEntry & { value: number; hadRecentInput: boolean };
type Interaction = PerformanceEntry & { interactionId: number };

// region vitals
export function observeVitals(report: (values: Record<string, number>) => void): () => void {
  let lcp: number | undefined;
  let inp: number | undefined;
  let cls = 0;
  let longTasks = 0;
  let sent = false;

  const onInteraction = (entry: PerformanceEntry) => {
    if ((entry as Interaction).interactionId) inp = Math.max(inp ?? 0, entry.duration);
  };
  const observers = [
    // 会来好几次，越往后越大，以最后一次为准
    watch('largest-contentful-paint', {}, (entry) => (lcp = entry.startTime)),
    // 用户自己点开东西引起的移动不算
    watch('layout-shift', {}, (entry) => {
      if (!(entry as Shift).hadRecentInput) cls += (entry as Shift).value;
    }),
    watch('event', { durationThreshold: 40 }, onInteraction),
    // 监控启动之前的操作，浏览器只替你留着 104 毫秒以上的。第一次操作例外，多快都有
    watch('first-input', {}, onInteraction),
    watch('longtask', {}, () => (longTasks += 1)),
  ];

  const onHide = () => {
    if (document.visibilityState !== 'hidden' || sent) return;
    sent = true;
    report({ ...(lcp && { lcp }), ...(inp && { inp }), cls, longTasks });
  };
  // 捕获阶段先执行，赶在发送器清空队列之前
  window.addEventListener('visibilitychange', onHide, true);
  return () => {
    window.removeEventListener('visibilitychange', onHide, true);
    for (const observer of observers) observer?.disconnect();
  };
}
// endregion vitals

function watch(type: string, options: object, onEntry: (entry: PerformanceEntry) => void) {
  if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) return;
  const observer = new PerformanceObserver((list) => list.getEntries().forEach(onEntry));
  observer.observe({ type, buffered: true, ...options });
  return observer;
}
