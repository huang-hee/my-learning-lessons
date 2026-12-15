import { MilestoneDiamond, TraceColumn } from './Trace.tsx';
import './pages.css';

export interface MilestoneProps {
  label: string;
  name: string;
  note?: string | undefined;
  /** 只在桌面显示的补充说明，手机上放不下 */
  detail?: string | undefined;
  reached: boolean;
  size: 'roadmap' | 'compact';
  lineTop: boolean;
  lineBottom: boolean;
  lineTopDone?: boolean;
  lineBottomDone?: boolean;
  as?: 'li' | 'div';
}

/** 里程碑：菱形节点插在轨迹线上；说明整体换行，不拆开 */
export function Milestone({
  label,
  name,
  note,
  detail,
  reached,
  size,
  lineTop,
  lineBottom,
  lineTopDone,
  lineBottomDone,
  as: Tag = 'li',
}: MilestoneProps) {
  const roadmap = size === 'roadmap';
  return (
    <Tag className={`mll-milestone mll-milestone--${size}${reached ? ' is-reached' : ''}`}>
      <TraceColumn
        variant={roadmap ? 'milestone' : 'milestone-mini'}
        lineTop={lineTop}
        lineBottom={lineBottom}
        lineTopDone={lineTopDone}
        lineBottomDone={lineBottomDone}
      >
        <MilestoneDiamond reached={reached} size={roadmap ? 'lg' : 'md'} />
      </TraceColumn>
      <p className="mll-milestone__content">
        <span className="mll-milestone__label">{label}</span>
        <span className="mll-milestone__name">{name}</span>
        {note && (
          <span className="mll-milestone__note">
            {note}
            {detail && <span className="mll-milestone__detail">，{detail}</span>}
          </span>
        )}
        <span className="mll-visually-hidden">（{reached ? '已达成' : '未达成'}）</span>
      </p>
    </Tag>
  );
}
