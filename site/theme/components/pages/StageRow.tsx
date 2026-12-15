import type { Stage } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import { Icon } from '../../icons/Icon.tsx';
import type { StageProgress } from '../../lib/curriculum.ts';
import { stageHref, stageLabel, stageProgressName } from '../../lib/data.ts';
import { ProgressMeter } from '../ui/ProgressMeter.tsx';
import { Tag } from '../ui/Tag.tsx';
import {
  stageMetaText,
  stageProgressLabel,
  TRACE_STATUS_TEXT,
  type TraceStatus,
} from './page-logic.ts';
import { TraceColumn, TraceNode } from './Trace.tsx';
import './pages.css';

/** 进度条文案桌面和手机不同：两份都渲染，按断点显示其一（隐藏的那份不进读屏） */
function StageMeters({ stage, progress }: { stage: Stage; progress: StageProgress }) {
  return (
    <>
      <ProgressMeter
        className="mll-stage-row__meter mll-only-desktop"
        done={progress.done}
        published={progress.published}
        total={progress.total}
        label={stageProgressLabel(progress, false)}
        ariaLabel={stageProgressName(stage)}
      />
      <ProgressMeter
        className="mll-stage-row__meter mll-stage-row__meter--stacked mll-only-mobile"
        done={progress.done}
        published={progress.published}
        total={progress.total}
        label={stageProgressLabel(progress, true)}
        ariaLabel={stageProgressName(stage)}
      />
    </>
  );
}

export interface StageRowProps {
  stage: Stage;
  progress: StageProgress;
  status: TraceStatus;
  lineTop: boolean;
  lineBottom: boolean;
  lineTopDone?: boolean;
  lineBottomDone?: boolean;
}

/** 学习路线上的阶段行：整阶段编写中时收起为一行，仍可进入阶段页看大纲 */
export function StageRow({
  stage,
  progress,
  status,
  lineTop,
  lineBottom,
  lineTopDone,
  lineBottomDone,
}: StageRowProps) {
  const draft = status === 'draft';
  return (
    <li className={`mll-stage-row mll-stage-row--${status}`}>
      <TraceColumn
        variant={draft ? 'stage-draft' : 'stage'}
        lineTop={lineTop}
        lineBottom={lineBottom}
        lineTopDone={lineTopDone}
        lineBottomDone={lineBottomDone}
      >
        <TraceNode status={status} size="lg" />
      </TraceColumn>
      <div className="mll-stage-row__wrap">
        {draft ? (
          <Link className="mll-stage-row__collapsed" href={stageHref(stage)}>
            <span className="mll-stage-row__number">{stageLabel(stage)}</span>
            <h2 className="mll-stage-row__name mll-stage-row__name--draft">{stage.title}</h2>
            <span className="mll-stage-row__meta mll-only-desktop">{stageMetaText(progress)}</span>
            <span className="mll-stage-row__meta mll-only-mobile">编写中</span>
            <Icon className="mll-stage-row__chevron" name="chevron-right" />
          </Link>
        ) : (
          <Link className="mll-stage-row__card" href={stageHref(stage)}>
            <div className="mll-stage-row__title-row">
              <span className="mll-stage-row__number">{stageLabel(stage)}</span>
              <h2 className="mll-stage-row__name">{stage.title}</h2>
              <span className="mll-stage-row__meta mll-only-desktop">
                {stageMetaText(progress)}
              </span>
              <span className="mll-stage-row__meta mll-only-mobile">{progress.total} 节</span>
              <span className="mll-visually-hidden">（{TRACE_STATUS_TEXT[status]}）</span>
              <Icon className="mll-stage-row__chevron" name="chevron-right" />
            </div>
            <span className="mll-stage-row__goal">学完能做到：{stage.goal}</span>
            <span className="mll-stage-row__footer">
              <span className="mll-stage-row__direction">能力方向：{stage.direction}</span>
              <StageMeters stage={stage} progress={progress} />
            </span>
          </Link>
        )}
      </div>
    </li>
  );
}

/** 补课组：从主线分出的旁支卡片，单独显示自己的进度（不计入主线连线） */
export function StageBranchRow({
  stage,
  progress,
  passed,
  description,
}: {
  stage: Stage;
  progress: StageProgress;
  passed: boolean;
  description: string;
}) {
  return (
    <li className="mll-stage-row mll-stage-row--branch">
      <span className="mll-tr mll-tr--stage mll-tr--branch" aria-hidden="true">
        <span className={`mll-tr__line mll-tr__line--full${passed ? ' is-done' : ''}`} />
        <span className="mll-tr__elbow" />
      </span>
      <div className="mll-stage-row__wrap mll-stage-row__wrap--branch">
        <Link className="mll-stage-row__branch-card" href={stageHref(stage)}>
          <div className="mll-stage-row__title-row">
            <span className="mll-stage-row__number">{stage.id}</span>
            <h2 className="mll-stage-row__branch-name">{stage.title}</h2>
            <Tag>旁支</Tag>
            <span className="mll-stage-row__spacer" />
            <span className="mll-stage-row__meta mll-only-desktop">{stageMetaText(progress)}</span>
            <span className="mll-stage-row__meta mll-only-mobile">
              {progress.published === 0 ? '编写中' : `${progress.total} 节`}
            </span>
            <Icon className="mll-stage-row__chevron" name="chevron-right" />
          </div>
          <span className="mll-stage-row__branch-desc">{description}</span>
          <ProgressMeter
            className="mll-stage-row__meter mll-stage-row__meter--branch"
            done={progress.done}
            published={progress.published}
            total={progress.total}
            label={stageProgressLabel(progress, true)}
            ariaLabel={stageProgressName(stage)}
          />
        </Link>
      </div>
    </li>
  );
}
