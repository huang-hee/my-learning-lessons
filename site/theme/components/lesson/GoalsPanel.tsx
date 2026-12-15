import type { Lesson } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import { lessonHref } from '../../lib/data.ts';
import type { LessonContext } from '../../lib/lesson-frontmatter.ts';
import { useProgress } from '../../progress/useProgress.ts';
import { InlineText } from './InlineText.tsx';
import './lesson.css';

type PrereqStatus = 'done' | 'todo' | 'draft';

const PREREQ_TEXT: Record<PrereqStatus, string> = {
  done: '已完成',
  todo: '未学',
  draft: '编写中',
};

/** 与课程列表的轨迹节点同一套：已完成实心对勾、未学空心圆、编写中虚线圆 */
function PrereqNode({ status }: { status: PrereqStatus }) {
  if (status === 'done') {
    return (
      <svg className="mll-prereq__node" viewBox="0 0 12 12" aria-hidden="true">
        <circle cx="6" cy="6" r="6" fill="var(--color-trace-done)" />
        <path
          d="M8.67 4.33L5 8L3.33 6.33"
          fill="none"
          stroke="var(--color-bg-canvas)"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg className="mll-prereq__node" viewBox="0 0 12 12" aria-hidden="true">
      <circle
        cx="6"
        cy="6"
        r="4.25"
        fill="var(--color-bg-canvas)"
        stroke={status === 'draft' ? 'var(--color-trace-draft)' : 'var(--color-trace-todo)'}
        strokeWidth="1.5"
        strokeDasharray={status === 'draft' ? '2 2' : undefined}
      />
    </svg>
  );
}

function PrereqItem({ lesson, done }: { lesson: Lesson; done: boolean }) {
  const status: PrereqStatus = lesson.status !== 'published' ? 'draft' : done ? 'done' : 'todo';
  const title = `${lesson.id} ${lesson.title}`;
  return (
    <li className={`mll-prereq mll-prereq--${status}`}>
      <PrereqNode status={status} />
      {status === 'draft' ? (
        // 编写中的课没有页面，不渲染成链接
        <span className="mll-prereq__title">{title}</span>
      ) : (
        <Link href={lessonHref(lesson)} className="mll-prereq__title mll-prereq__link">
          {title}
        </Link>
      )}
      <span className="mll-prereq__status">
        <span className="mll-visually-hidden">（</span>
        {PREREQ_TEXT[status]}
        <span className="mll-visually-hidden">）</span>
      </span>
    </li>
  );
}

/** 学习目标 + 前置课程；两者都没有时不显示 */
export function GoalsPanel({ context }: { context: LessonContext }) {
  const { goals, prerequisites } = context;
  const { isDone } = useProgress();
  if (goals.length === 0 && prerequisites.length === 0) return null;

  return (
    <section className="mll-goals" aria-label="学习目标与前置课程">
      {goals.length > 0 && (
        <div className="mll-goals__group">
          <h2 className="mll-goals__label" id="mll-goals-title">
            学习目标
          </h2>
          <ul className="mll-goals__list" aria-labelledby="mll-goals-title">
            {goals.map((goal) => (
              <li key={goal} className="mll-goals__item">
                <InlineText text={goal} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {goals.length > 0 && prerequisites.length > 0 && <hr className="mll-goals__divider" />}
      {prerequisites.length > 0 && (
        <div className="mll-goals__group">
          <h2 className="mll-goals__label" id="mll-prereq-title">
            前置课程
          </h2>
          <ul className="mll-prereq-list" aria-labelledby="mll-prereq-title">
            {prerequisites.map((lesson) => (
              <PrereqItem key={lesson.id} lesson={lesson} done={isDone(lesson.id)} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
