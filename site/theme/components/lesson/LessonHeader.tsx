import { Link } from '@rspress/core/theme';
import type { CSSProperties } from 'react';
import { Icon } from '../../icons/Icon.tsx';
import { stageLessons } from '../../lib/curriculum.ts';
import { curriculum, ROADMAP_HREF, stageHref, stageLabel } from '../../lib/data.ts';
import type { LessonContext } from '../../lib/lesson-frontmatter.ts';
import { lessonLanguageName, lessonPosition } from './lesson-utils.ts';
import './lesson.css';

/** 补课组的阶段名本身就是称呼，不再重复 */
function stageCrumb(context: LessonContext): string {
  const { stage } = context;
  return stage.optional ? stage.title : `${stageLabel(stage)} · ${stage.title}`;
}

/** 课文标题区：面包屑、「编号 课程名」、语言 · 节次 · 能力方向 */
export function LessonHeader({ context }: { context: LessonContext }) {
  const { lesson, stage, language } = context;
  const { index, total } = lessonPosition(stageLessons(curriculum, stage.id), lesson.id);
  // 每种语言的标识色在 tokens.css 里以 --color-lang-<语言> 定义，没定义的用中性色
  const languageStyle = language
    ? ({
        '--mll-lang-color': `var(--color-lang-${language.toLowerCase()}, var(--color-icon-muted))`,
      } as CSSProperties)
    : undefined;

  return (
    <header className="mll-lesson-header">
      <nav className="mll-breadcrumb" aria-label="面包屑">
        <ol className="mll-breadcrumb__list">
          <li className="mll-breadcrumb__item">
            <Link href={ROADMAP_HREF} className="mll-breadcrumb__link">
              学习路线
            </Link>
            <Icon name="chevron-right" size={12} className="mll-breadcrumb__sep" />
          </li>
          <li className="mll-breadcrumb__item">
            <Link href={stageHref(stage)} className="mll-breadcrumb__link">
              {stageCrumb(context)}
            </Link>
            <Icon name="chevron-right" size={12} className="mll-breadcrumb__sep" />
          </li>
          <li className="mll-breadcrumb__item">
            <span className="mll-breadcrumb__current" aria-current="page">
              {lesson.id}
            </span>
          </li>
        </ol>
      </nav>
      <h1
        className="mll-lesson-header__title"
        data-has-enumeration={lesson.title.includes('、') || undefined}
      >
        {lesson.id} {lesson.title}
      </h1>
      <ul className="mll-lesson-meta" aria-label="课程信息">
        {language && (
          <li className="mll-lesson-meta__item mll-lesson-meta__language" style={languageStyle}>
            <span className="mll-lesson-meta__dot" aria-hidden="true" />
            <span className="mll-visually-hidden">语言：</span>
            {lessonLanguageName(language)}
          </li>
        )}
        {index > 0 && (
          <li className="mll-lesson-meta__item">
            第 {index} 节，共 {total} 节
          </li>
        )}
        <li className="mll-lesson-meta__item">能力方向：{stage.direction}</li>
      </ul>
    </header>
  );
}
