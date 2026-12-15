import type { Stage } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import type { StageProgress } from '../../lib/curriculum.ts';
import { stageHref } from '../../lib/data.ts';
import {
  stageMetaCompact,
  stageMetaText,
  TRACE_STATUS_TEXT,
  type TraceStatus,
} from './page-logic.ts';
import { TraceColumn, TraceNode } from './Trace.tsx';
import './pages.css';

export interface StageMiniProps {
  stage: Stage;
  progress: StageProgress;
  status: TraceStatus;
  lineTop: boolean;
  lineBottom: boolean;
  lineTopDone?: boolean;
  lineBottomDone?: boolean;
}

/** 首页「课程轨迹」里的紧凑阶段行 */
export function StageMini({
  stage,
  progress,
  status,
  lineTop,
  lineBottom,
  lineTopDone,
  lineBottomDone,
}: StageMiniProps) {
  return (
    <li className={`mll-stage-mini mll-stage-mini--${status}`}>
      <TraceColumn
        variant="mini"
        lineTop={lineTop}
        lineBottom={lineBottom}
        lineTopDone={lineTopDone}
        lineBottomDone={lineBottomDone}
      >
        <TraceNode status={status} size="md" />
      </TraceColumn>
      <Link className="mll-stage-mini__content" href={stageHref(stage)}>
        <span className="mll-stage-mini__number">{stage.id}</span>
        <span className="mll-stage-mini__name">{stage.title}</span>
        <span className="mll-stage-mini__meta mll-only-desktop">{stageMetaText(progress)}</span>
        <span className="mll-stage-mini__meta mll-only-mobile">{stageMetaCompact(progress)}</span>
        {status !== 'draft' && (
          <span className="mll-visually-hidden">（{TRACE_STATUS_TEXT[status]}）</span>
        )}
      </Link>
    </li>
  );
}

/** 补课组旁支：主线穿过，向右分出一个小节点 */
export function StageMiniBranch({
  stage,
  progress,
  passed,
}: {
  stage: Stage;
  progress: StageProgress;
  /** 旁支所在位置的主线是否已走过 */
  passed: boolean;
}) {
  const draft = progress.published === 0;
  const done = !draft && progress.done === progress.total;
  return (
    <li className="mll-stage-mini mll-stage-mini--branch">
      <span className="mll-tr mll-tr--mini mll-tr--branch" aria-hidden="true">
        <span className={`mll-tr__line mll-tr__line--full${passed ? ' is-done' : ''}`} />
        <span className="mll-tr__elbow" />
      </span>
      <Link
        className="mll-stage-mini__content mll-stage-mini__content--branch"
        href={stageHref(stage)}
      >
        <span
          className={`mll-branch-dot${draft ? ' is-draft' : ''}${done ? ' is-done' : ''}`}
          aria-hidden="true"
        />
        <span className="mll-stage-mini__number">{stage.id}</span>
        <span className="mll-stage-mini__name">
          {stage.title}
          <span className="mll-only-desktop">（旁支）</span>
        </span>
        <span className="mll-stage-mini__meta mll-only-desktop">{stageMetaText(progress)}</span>
        <span className="mll-stage-mini__meta mll-only-mobile">{stageMetaCompact(progress)}</span>
      </Link>
    </li>
  );
}
