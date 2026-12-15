import './ui.css';

export interface ProgressMeterProps {
  done: number;
  /** 已上线节数；不传时不画已上线段（如侧边栏只看完成度） */
  published?: number;
  total: number;
  label: string;
  /** 读屏读出的名称：说明是哪个范围的进度，如「阶段 1 学习进度」 */
  ariaLabel: string;
  className?: string;
}

const percent = (value: number, total: number) =>
  total > 0 ? `${Math.min(100, (value / total) * 100)}%` : '0%';

/** 分母统一用总节数；已完成为 0 时只显示空轨道 */
export function ProgressMeter({
  done,
  published,
  total,
  label,
  ariaLabel,
  className,
}: ProgressMeterProps) {
  const showSegments = done > 0;
  return (
    <div className={['mll-progress', className].filter(Boolean).join(' ')}>
      <div
        className="mll-progress__bar"
        role="progressbar"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={label}
      >
        {showSegments && published !== undefined && (
          <span className="mll-progress__online" style={{ width: percent(published, total) }} />
        )}
        {showSegments && (
          <span className="mll-progress__done" style={{ width: percent(done, total) }} />
        )}
      </div>
      <span className="mll-progress__label">{label}</span>
    </div>
  );
}
