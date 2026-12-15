import type { ReactNode } from 'react';
import type { TraceStatus } from './page-logic.ts';
import './trace.css';

export type TraceSize = 'md' | 'lg';

const CHECK_PATH = 'M13.3333 4L6 11.3333L2.66667 8';

/**
 * 轨迹节点：几何与设计稿一致，颜色走变量以适配深色（设计稿导出的 SVG 写死了白底和色值）。
 * md 用于课程行、首页轨迹；lg 用于路线图阶段行。
 */
export function TraceNode({ status, size }: { status: TraceStatus; size: TraceSize }) {
  const large = size === 'lg';
  if (status === 'done') {
    const box = large ? 18 : 14;
    const icon = large ? 12 : 10;
    const offset = (box - icon) / 2;
    return (
      <svg
        className="mll-tr__node"
        width={box}
        height={box}
        viewBox={`0 0 ${box} ${box}`}
        aria-hidden="true"
      >
        <circle cx={box / 2} cy={box / 2} r={box / 2} fill="var(--color-trace-done)" />
        <g transform={`translate(${offset} ${offset}) scale(${icon / 16})`}>
          <path
            d={CHECK_PATH}
            fill="none"
            stroke="var(--color-bg-canvas)"
            strokeWidth={large ? 2 : 1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    );
  }
  if (status === 'current') {
    const box = large ? 18 : 14;
    const ring = large ? 2.5 : 2;
    return (
      <svg
        className="mll-tr__node"
        width={box}
        height={box}
        viewBox={`0 0 ${box} ${box}`}
        aria-hidden="true"
      >
        <circle
          cx={box / 2}
          cy={box / 2}
          r={box / 2 - ring / 2}
          fill="var(--color-bg-canvas)"
          stroke="var(--color-trace-current)"
          strokeWidth={ring}
        />
        <circle cx={box / 2} cy={box / 2} r={large ? 4 : 3} fill="var(--color-trace-current)" />
      </svg>
    );
  }
  const box = large ? 14 : 10;
  const stroke = large ? 2 : 1.5;
  const draft = status === 'draft';
  return (
    <svg
      className="mll-tr__node"
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      aria-hidden="true"
    >
      <circle
        cx={box / 2}
        cy={box / 2}
        r={box / 2 - stroke / 2}
        fill="var(--color-bg-canvas)"
        stroke={draft ? 'var(--color-trace-draft)' : 'var(--color-trace-todo)'}
        strokeWidth={stroke}
        strokeDasharray={draft ? (large ? '2.5 2.5' : '2 2') : undefined}
      />
    </svg>
  );
}

/** 里程碑菱形：达成为实心绿，未达成为空心灰 */
export function MilestoneDiamond({ reached, size }: { reached: boolean; size: TraceSize }) {
  const box = size === 'lg' ? 16 : 12;
  const inset = box * (1.06667 / 16);
  const mid = box / 2;
  const color = reached ? 'var(--color-trace-done)' : 'var(--color-trace-todo)';
  return (
    <svg
      className="mll-tr__node"
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      aria-hidden="true"
    >
      <path
        d={`M${mid} ${inset}L${box - inset} ${mid}L${mid} ${box - inset}L${inset} ${mid}Z`}
        fill={reached ? color : 'var(--color-bg-canvas)'}
        stroke={color}
        strokeWidth={box * (2.13333 / 16)}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface TraceColumnProps {
  /** 节点圆心距行顶的距离由使用处的类名决定（mll-tr--lesson 等） */
  variant: 'lesson' | 'mini' | 'stage' | 'stage-draft' | 'milestone' | 'milestone-mini';
  lineTop: boolean;
  lineBottom: boolean;
  lineTopDone?: boolean;
  lineBottomDone?: boolean;
  children: ReactNode;
}

/** 行左侧的轨迹列：上下两段线在节点圆心处接上，节点盖在线上 */
export function TraceColumn({
  variant,
  lineTop,
  lineBottom,
  lineTopDone = false,
  lineBottomDone = false,
  children,
}: TraceColumnProps) {
  return (
    <span className={`mll-tr mll-tr--${variant}`} aria-hidden="true">
      {lineTop && (
        <span className={`mll-tr__line mll-tr__line--top${lineTopDone ? ' is-done' : ''}`} />
      )}
      {lineBottom && (
        <span className={`mll-tr__line mll-tr__line--bottom${lineBottomDone ? ' is-done' : ''}`} />
      )}
      {children}
    </span>
  );
}
