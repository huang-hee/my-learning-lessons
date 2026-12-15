import type { Lesson } from '@mll/curriculum';
import { Link } from '@rspress/core/theme';
import { useState } from 'react';
import { Icon } from '../../icons/Icon.tsx';
import { adjacentLessons } from '../../lib/curriculum.ts';
import { curriculum, lessonHref } from '../../lib/data.ts';
import type { LessonContext } from '../../lib/lesson-frontmatter.ts';
import { useProgress } from '../../progress/useProgress.ts';
import { Button } from '../ui/Button.tsx';
import { Tag } from '../ui/Tag.tsx';
import './lesson.css';

/**
 * 标记完成：未完成 →「标记完成」；已完成 →「取消完成」；写入失败时提示「当前浏览器无法保存进度」，
 * 按钮保留可再试。按钮始终是同一个元素，点击后焦点不会丢。
 */
function MarkComplete({ lessonId }: { lessonId: string }) {
  const { isDone, markComplete, unmark } = useProgress();
  const done = isDone(lessonId);
  const [failed, setFailed] = useState(false);

  const onClick = () => {
    // 连续点击以最后一次为准：每次都按当前状态取反，存储模块每次读最新值再写
    const ok = done ? unmark(lessonId) : markComplete(lessonId);
    setFailed(!ok);
  };

  const state = failed ? 'unavailable' : done ? 'done' : 'todo';
  const title =
    state === 'unavailable' ? '当前浏览器无法保存进度' : done ? '这一节已完成' : '学完这一节了吗';
  const description =
    state === 'unavailable'
      ? '浏览器禁用了本地存储，或处于无痕模式。阅读和自测题不受影响。'
      : done
        ? '进度已保存在当前浏览器，路线图和课程列表已同步。'
        : '标记后，进度保存在当前浏览器，路线图和课程列表会同步更新。';

  return (
    <div className={`mll-mark mll-mark--${state}`}>
      {state === 'unavailable' && (
        <Icon name="alert-triangle" size={20} className="mll-mark__icon mll-mark__icon--warning" />
      )}
      {state === 'done' && (
        <svg className="mll-mark__icon" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="10" fill="var(--color-trace-done)" />
          <path
            d="M14.08 6.5L8.13 12.46L5.42 9.75"
            fill="none"
            stroke="var(--color-bg-canvas)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {/* 状态变化时由读屏播报标题和说明 */}
      <div className="mll-mark__text" role="status">
        <p className="mll-mark__title">{title}</p>
        <p className="mll-mark__desc">{description}</p>
      </div>
      <Button
        variant={done ? 'secondary' : 'primary'}
        icon={done ? undefined : 'check'}
        className="mll-mark__action"
        onClick={onClick}
      >
        {done ? '取消完成' : '标记完成'}
      </Button>
    </div>
  );
}

function PagerCard({ lesson, direction }: { lesson: Lesson; direction: 'prev' | 'next' }) {
  const hint = direction === 'prev' ? '上一节' : '下一节';
  const title = `${lesson.id} ${lesson.title}`;
  const hintRow = (
    <span className="mll-pager__hint">
      {direction === 'prev' && <Icon name="arrow-left" size={14} />}
      {hint}
      {direction === 'next' && <Icon name="arrow-right" size={14} />}
    </span>
  );
  const className = `mll-pager__card mll-pager__card--${direction}`;

  if (lesson.status !== 'published') {
    return (
      <div className={`${className} mll-pager__card--draft`} role="link" aria-disabled="true">
        {hintRow}
        <span className="mll-pager__title-row">
          <span className="mll-pager__title">{title}</span>
          <Tag className="mll-pager__tag">编写中</Tag>
        </span>
      </div>
    );
  }
  return (
    <Link href={lessonHref(lesson)} className={className} rel={direction}>
      {hintRow}
      <span className="mll-pager__title">{title}</span>
    </Link>
  );
}

/** 课文底部：标记完成 + 上一节 / 下一节（按总表顺序，不跳过编写中的课） */
export function LessonFooter({ context }: { context: LessonContext }) {
  const { prev, next } = adjacentLessons(curriculum, context.lesson.id);
  return (
    <footer className="mll-lesson-footer">
      {/* 换课时重置「写入失败」的提示 */}
      <MarkComplete key={context.lesson.id} lessonId={context.lesson.id} />
      {(prev || next) && (
        <nav className="mll-pager" aria-label="上一节与下一节">
          {prev && <PagerCard lesson={prev} direction="prev" />}
          {next && <PagerCard lesson={next} direction="next" />}
        </nav>
      )}
    </footer>
  );
}
