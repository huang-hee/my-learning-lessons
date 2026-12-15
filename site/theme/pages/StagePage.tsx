import type { Stage } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import { Breadcrumb } from '../components/pages/Breadcrumb.tsx';
import { LessonList } from '../components/pages/LessonRow.tsx';
import { LinkButton } from '../components/pages/LinkButton.tsx';
import { Milestone } from '../components/pages/Milestone.tsx';
import {
  adjacentStages,
  currentLessonId,
  lessonStatus,
  milestoneLabel,
  milestoneReached,
  stageAction,
  stageHeading,
  stageMilestone,
  stageProgressLabel,
} from '../components/pages/page-logic.ts';
import { SiteFooter } from '../components/pages/SiteFooter.tsx';
import { ProgressMeter } from '../components/ui/ProgressMeter.tsx';
import { Icon } from '../icons/Icon.tsx';
import { stageLessons, stageProgress } from '../lib/curriculum.ts';
import {
  curriculum,
  getStage,
  lessonHref,
  ROADMAP_HREF,
  stageHref,
  stageLabel,
  stageProgressName,
} from '../lib/data.ts';
import { useProgress } from '../progress/useProgress.ts';
import NotFoundPage from './NotFoundPage.tsx';
import './stage.css';

function StagePager({ stage }: { stage: Stage }) {
  const { prev, next } = adjacentStages(curriculum, stage.id);
  if (!prev && !next) return null;
  return (
    <nav className="mll-stage-pager" aria-label="相邻阶段">
      {prev ? (
        <Link className="mll-stage-pager__item" href={stageHref(prev)}>
          <span className="mll-stage-pager__hint">
            <Icon name="arrow-left" size={14} />
            上一阶段
          </span>
          <span className="mll-stage-pager__name">{stageHeading(prev)}</span>
        </Link>
      ) : (
        <span className="mll-stage-pager__placeholder" />
      )}
      {next ? (
        <Link className="mll-stage-pager__item mll-stage-pager__item--next" href={stageHref(next)}>
          <span className="mll-stage-pager__hint">
            下一阶段
            <Icon name="arrow-right" size={14} />
          </span>
          <span className="mll-stage-pager__name">{stageHeading(next)}</span>
        </Link>
      ) : (
        <span className="mll-stage-pager__placeholder" />
      )}
    </nav>
  );
}

function StageContent({ stage }: { stage: Stage }) {
  const { completed, lastVisited } = useProgress();
  const lessons = stageLessons(curriculum, stage.id);
  const progress = stageProgress(curriculum, stage.id, completed);
  const action = stageAction(curriculum, stage.id, completed, lastVisited);
  const current = currentLessonId(curriculum, completed, lastVisited);
  const statuses = lessons.map((lesson) => lessonStatus(lesson, completed, current));
  const milestone = stageMilestone(curriculum, stage.id);
  const reached = milestone ? milestoneReached(curriculum, milestone, completed) : false;
  const drafting = progress.published === 0;

  return (
    <>
      <header className="mll-stage__header">
        <Breadcrumb
          items={[{ label: '学习路线', href: ROADMAP_HREF }, { label: stageLabel(stage) }]}
        />
        <h1 className="mll-page-title">{stageHeading(stage)}</h1>
        <p className="mll-page-lead">学完能做到：{stage.goal}。</p>
        <ul className="mll-stage__meta">
          <li>{progress.total} 节</li>
          <li>能力方向：{stage.direction}</li>
          {milestone && (
            <li>
              学完达成{milestoneLabel(curriculum, milestone)}：{milestone.title}
            </li>
          )}
        </ul>
        <ProgressMeter
          className="mll-stage__meter"
          done={progress.done}
          published={progress.published}
          total={progress.total}
          label={stageProgressLabel(progress, true)}
          ariaLabel={stageProgressName(stage)}
        />
        {(action.kind === 'start' || action.kind === 'continue') && (
          <div className="mll-stage__actions">
            <LinkButton
              href={lessonHref(action.lesson)}
              icon="arrow-right"
              className="mll-stage__primary"
            >
              {action.kind === 'start' ? '开始学习' : '继续学习'}：{action.lesson.id}{' '}
              {action.lesson.title}
            </LinkButton>
          </div>
        )}
        {action.kind === 'allDone' && (
          <p className="mll-stage__done">
            <Icon name="circle-check" />
            本阶段已上线的课程都已完成
          </p>
        )}
        {drafting && (
          <p className="mll-stage__drafting">
            这个阶段的课程还在编写中，下面是课程大纲。上线后会出现在学习路线里并标为「未学」。
          </p>
        )}
      </header>
      <section className="mll-stage__lessons" aria-label={`${stageLabel(stage)}课程列表`}>
        <LessonList
          lessons={lessons}
          statuses={statuses}
          continues={milestone !== undefined}
          nextStatus={milestone ? (reached ? 'done' : 'todo') : undefined}
        />
        {milestone && (
          <Milestone
            as="div"
            size="compact"
            label={milestoneLabel(curriculum, milestone)}
            name={milestone.title}
            note="学完本阶段"
            reached={reached}
            lineTop
            lineBottom={false}
            lineTopDone={statuses.at(-1) === 'done' && reached}
          />
        )}
      </section>
      <StagePager stage={stage} />
    </>
  );
}

export default function StagePage({ stageId }: { stageId: string }) {
  const stage = getStage(stageId);
  if (!stage) return <NotFoundPage />;
  return (
    <div className="mll-page mll-stage">
      <main id="mll-main" className="mll-page__main mll-stage__body" tabIndex={-1}>
        <StageContent stage={stage} />
      </main>
      <SiteFooter />
    </div>
  );
}
