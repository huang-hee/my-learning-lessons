// 一行右侧的耗时条、耗时和状态。这个文件是现成的，练习里不用改。
import { useSyncExternalStore, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import type { Clock } from './clock.ts';
import { formatMs } from './labels.ts';
import { elapsed, placement, type Span } from './model.ts';

const neverChanges = () => () => {};

/** 只有还没结束的一段才订阅时钟，已经结束的行不会被时钟叫醒 */
function useNow(span: Span, clock: Clock): number {
  return useSyncExternalStore(span.endedAtMs === null ? clock.subscribe : neverChanges, clock.now);
}

type MetricsProps = {
  span: Span & { status: string };
  label: string;
  /** 所属任务的起点，横条从这里开始量 */
  runStartedAtMs: number | null;
  clock: Clock;
};

// region metrics
export function Metrics({ span, label, runStartedAtMs, clock }: MetricsProps): ReactElement {
  const nowMs = useNow(span, clock);
  const ms = elapsed(span, nowMs);
  const bar = placement(span, runStartedAtMs, nowMs);
  return (
    <span className="metrics">
      <span className="track" aria-hidden="true">
        {bar && (
          <span
            className="bar"
            style={{ '--from': bar.from, '--length': bar.length } as CSSProperties}
          />
        )}
      </span>
      <span className="elapsed">{ms === null ? '—' : formatMs(ms)}</span>
      <span className="status" data-state={span.status}>
        {label}
      </span>
    </span>
  );
}
// endregion metrics

// region scale
/** 总时长只写在外层的一个 CSS 变量里：它变了，里面的行不用重新渲染 */
export function Scale({
  run,
  clock,
  children,
}: {
  run: Span;
  clock: Clock;
  children: ReactNode;
}): ReactElement {
  const nowMs = useNow(run, clock);
  const total = run.startedAtMs === null ? 1 : (run.endedAtMs ?? nowMs) - run.startedAtMs;
  return <div style={{ '--total': Math.max(1, total) } as CSSProperties}>{children}</div>;
}
// endregion scale
