import type { Lesson, Stage } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import { useLayoutEffect, useRef } from 'react';
import { Icon } from '../icons/Icon.tsx';
import { ProgressMeter } from '../components/ui/ProgressMeter.tsx';
import { Tag } from '../components/ui/Tag.tsx';
import { stageLessons, stageProgress } from '../lib/curriculum.ts';
import {
  curriculum,
  lessonHref,
  ROADMAP_HREF,
  stageLabel,
  stageProgressName,
} from '../lib/data.ts';
import { useProgress } from '../progress/useProgress.ts';
import { scrollIntoContainer } from './scroll-into-container.ts';
import './lesson-nav.css';

type TraceStatus = 'done' | 'current' | 'todo' | 'draft';

/** 执行轨迹的节点：与设计稿同尺寸，颜色走变量以适配深色 */
function TraceNode({ status }: { status: TraceStatus }) {
  if (status === 'done') {
    return (
      <svg className="mll-trace__node mll-trace__node--lg" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="7" fill="var(--color-trace-done)" />
        <path
          d="M10.3333 4.5L5.75 9.08333L3.66667 7"
          fill="none"
          stroke="var(--color-bg-canvas)"
          strokeWidth="1.33333"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === 'current') {
    return (
      <svg className="mll-trace__node mll-trace__node--lg" viewBox="0 0 14 14" aria-hidden="true">
        <circle
          cx="7"
          cy="7"
          r="6"
          fill="var(--color-bg-canvas)"
          stroke="var(--color-trace-current)"
          strokeWidth="2"
        />
        <circle cx="7" cy="7" r="3" fill="var(--color-trace-current)" />
      </svg>
    );
  }
  return (
    <svg className="mll-trace__node" viewBox="0 0 10 10" aria-hidden="true">
      <circle
        cx="5"
        cy="5"
        r="4.25"
        fill="var(--color-bg-canvas)"
        stroke={status === 'draft' ? 'var(--color-trace-draft)' : 'var(--color-trace-todo)'}
        strokeWidth="1.5"
        strokeDasharray={status === 'draft' ? '2 2' : undefined}
      />
    </svg>
  );
}

const STATUS_TEXT: Record<TraceStatus, string> = {
  done: '已完成',
  current: '当前课程',
  todo: '未完成',
  draft: '编写中',
};

function LessonItem({
  lesson,
  status,
  first,
  last,
  lineDone,
  done,
}: {
  lesson: Lesson;
  status: TraceStatus;
  first: boolean;
  last: boolean;
  /** 连到下一节的线是否已走过 */
  lineDone: boolean;
  /** 已标记完成：当前课也可能已完成，读屏要把两个状态都念出来 */
  done: boolean;
}) {
  const body = (
    <>
      <span className="mll-lesson-item__number">{lesson.id}</span>
      <span className="mll-lesson-item__title">{lesson.title}</span>
      {status === 'draft' && <Tag className="mll-lesson-item__tag">编写中</Tag>}
      {/* 状态不只靠颜色：读屏读出状态文字 */}
      {status !== 'draft' && (
        <span className="mll-visually-hidden">
          （{status === 'current' && done ? '当前课程，已完成' : STATUS_TEXT[status]}）
        </span>
      )}
    </>
  );
  return (
    <li className={`mll-lesson-item mll-lesson-item--${status}`}>
      <span className="mll-trace" aria-hidden="true">
        {!first && (
          <span
            className={`mll-trace__line mll-trace__line--top${status === 'done' || status === 'current' ? ' is-done' : ''}`}
          />
        )}
        <TraceNode status={status === 'current' && done ? 'done' : status} />
        {!last && (
          <span
            className={`mll-trace__line mll-trace__line--bottom${lineDone ? ' is-done' : ''}`}
          />
        )}
      </span>
      {status === 'draft' ? (
        <span className="mll-lesson-item__content" aria-disabled="true">
          {body}
        </span>
      ) : (
        <Link
          className="mll-lesson-item__content"
          href={lessonHref(lesson)}
          aria-current={status === 'current' ? 'page' : undefined}
        >
          {body}
        </Link>
      )}
    </li>
  );
}

export function LessonNav({ stage, currentLessonId }: { stage: Stage; currentLessonId?: string }) {
  const { completed } = useProgress();
  const lessons = stageLessons(curriculum, stage.id);
  const progress = stageProgress(curriculum, stage.id, completed);
  const statusOf = (lesson: Lesson): TraceStatus => {
    if (lesson.status === 'writing') return 'draft';
    if (lesson.id === currentLessonId) return 'current';
    return Object.hasOwn(completed, lesson.id) ? 'done' : 'todo';
  };
  const statuses = lessons.map(statusOf);
  const navRef = useRef<HTMLElement>(null);

  // 打开页面或抽屉时把当前课程滚到侧边栏可见区域（只滚侧边栏自身，不动页面，不用动画）
  useLayoutEffect(() => {
    const current = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (current) scrollIntoContainer(current, true);
  }, [currentLessonId]);

  return (
    <nav ref={navRef} className="mll-lesson-nav" aria-label={`${stageLabel(stage)}课程列表`}>
      <Link className="mll-lesson-nav__back" href={ROADMAP_HREF}>
        <Icon name="arrow-left" size={14} />
        学习路线
      </Link>
      <div className="mll-lesson-nav__stage">
        <div className="mll-lesson-nav__stage-title">
          <span className="mll-lesson-nav__stage-label">{stageLabel(stage)}</span>
          <span className="mll-lesson-nav__stage-name">{stage.title}</span>
        </div>
        <ProgressMeter
          done={progress.done}
          total={progress.total}
          label={`已完成 ${progress.done} / ${progress.total}`}
          ariaLabel={stageProgressName(stage)}
        />
      </div>
      <ol className="mll-lesson-nav__list">
        {lessons.map((lesson, index) => (
          <LessonItem
            key={lesson.id}
            lesson={lesson}
            status={statuses[index] ?? 'todo'}
            first={index === 0}
            last={index === lessons.length - 1}
            done={Object.hasOwn(completed, lesson.id)}
            lineDone={
              statuses[index] === 'done' &&
              (statuses[index + 1] === 'done' || statuses[index + 1] === 'current')
            }
          />
        ))}
      </ol>
    </nav>
  );
}
