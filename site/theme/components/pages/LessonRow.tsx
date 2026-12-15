import type { Lesson } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import { Icon } from '../../icons/Icon.tsx';
import { lessonHref } from '../../lib/data.ts';
import { Tag } from '../ui/Tag.tsx';
import { traceSegments, type TraceStatus } from './page-logic.ts';
import { TraceColumn, TraceNode } from './Trace.tsx';
import './pages.css';

export interface LessonRowProps {
  lesson: Lesson;
  status: TraceStatus;
  lineTop: boolean;
  lineBottom: boolean;
  lineTopDone?: boolean;
  lineBottomDone?: boolean;
}

/** 课程行：编号、课程名、讲什么、练习产物；编写中不可点击 */
export function LessonRow({
  lesson,
  status,
  lineTop,
  lineBottom,
  lineTopDone,
  lineBottomDone,
}: LessonRowProps) {
  const body = (
    <>
      <span className="mll-lesson-row__title-row">
        <span className="mll-lesson-row__number">{lesson.id}</span>
        <span className="mll-lesson-row__title">{lesson.title}</span>
        {status === 'done' && <span className="mll-lesson-row__status">已完成</span>}
        {status === 'current' && <span className="mll-lesson-row__status">上次学到这里</span>}
        {status === 'todo' && <span className="mll-visually-hidden">（未学）</span>}
        {status === 'draft' ? (
          <Tag className="mll-lesson-row__tag">编写中</Tag>
        ) : (
          <Icon className="mll-lesson-row__chevron" name="chevron-right" />
        )}
      </span>
      <span className="mll-lesson-row__desc">
        <span className="mll-lesson-row__topic">讲什么：{lesson.summary}</span>
        <span className="mll-lesson-row__practice">练习：{lesson.deliverable}</span>
      </span>
    </>
  );
  return (
    <li className={`mll-lesson-row mll-lesson-row--${status}`}>
      <TraceColumn
        variant="lesson"
        lineTop={lineTop}
        lineBottom={lineBottom}
        lineTopDone={lineTopDone}
        lineBottomDone={lineBottomDone}
      >
        <TraceNode status={status} size="md" />
      </TraceColumn>
      {status === 'draft' ? (
        <div className="mll-lesson-row__content">{body}</div>
      ) : (
        <Link className="mll-lesson-row__content" href={lessonHref(lesson)}>
          {body}
        </Link>
      )}
    </li>
  );
}

export interface LessonListProps {
  lessons: readonly Lesson[];
  statuses: readonly TraceStatus[];
  /** 列表后面还接着里程碑时，最后一节的下行线要延续下去 */
  continues?: boolean;
  /** 接在后面那一项的状态，用来决定最后一段线是否走过 */
  nextStatus?: TraceStatus;
  className?: string;
}

export function LessonList({
  lessons,
  statuses,
  continues = false,
  nextStatus,
  className,
}: LessonListProps) {
  const segments = traceSegments(nextStatus ? [...statuses, nextStatus] : statuses);
  return (
    <ol className={['mll-lesson-list', className].filter(Boolean).join(' ')}>
      {lessons.map((lesson, index) => (
        <LessonRow
          key={lesson.id}
          lesson={lesson}
          status={statuses[index] ?? 'todo'}
          lineTop={index > 0}
          lineBottom={index < lessons.length - 1 || continues}
          lineTopDone={segments[index - 1] === true}
          lineBottomDone={segments[index] === true}
        />
      ))}
    </ol>
  );
}
