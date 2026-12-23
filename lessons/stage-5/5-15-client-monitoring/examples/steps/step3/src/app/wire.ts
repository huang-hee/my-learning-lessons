// region imports
import type { RootOptions } from 'react-dom/client';
import type { Monitor } from '../diagnostics/monitor.ts';
import { createStreamMeter } from '../diagnostics/stream-meter.ts';
import type { CallProbe, GatewayHooks } from '../gateway/gateway.ts';
// endregion imports

// region root
/** 传给 createRoot。整个页面的错误边界都归它管，边界自己不用改 */
export function rootOptions(monitor: Monitor): RootOptions {
  return {
    // 被某个错误边界接住的
    onCaughtError(error, { componentStack }) {
      console.error(error, componentStack);
      monitor.reportError(error, 'render', componentStack);
    },
    // 没有边界接住，整页已经被卸载
    onUncaughtError(error, { componentStack }) {
      console.error(error, componentStack);
      monitor.reportError(error, 'render', componentStack);
    },
  };
}
// endregion root

// region gateway
/** 传给 createGateway。换掉监控方案，只改这个文件 */
export function gatewayHooks(
  monitor: Monitor,
  onTrace: (traceId: string) => void = () => {},
): GatewayHooks {
  return {
    onCall({ operation, traceId }) {
      onTrace(traceId);
      // 现在就绑定。回答到一半用户切走了，报上去的仍是提问时的那次运行
      const { record, reportError } = monitor.bind({ traceId });
      const probe: CallProbe = {
        responded: (status, duration) =>
          record('request_finished', { operation, status, duration }),
        failed: (error) => reportError(error),
      };
      if (operation !== 'reply') return probe;
      const meter = createStreamMeter();
      return {
        ...probe,
        chunk: meter.chunk,
        ended(outcome) {
          const stats = meter.end(outcome);
          if (stats) record('reply_finished', stats);
        },
      };
    },
  };
}
// endregion gateway
