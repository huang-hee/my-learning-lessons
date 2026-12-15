import { useFrontmatter } from '@rspress/core/runtime';
import { DocContent } from '@rspress/core/theme';
import { useEffect } from 'react';
import { GoalsPanel } from '../components/lesson/GoalsPanel.tsx';
import { LessonFooter } from '../components/lesson/LessonFooter.tsx';
import { LessonHeader } from '../components/lesson/LessonHeader.tsx';
import { lessonMdxComponents } from '../components/lesson/mdx.tsx';
import { resolveLessonContext } from '../lib/lesson-frontmatter.ts';
import { useProgress } from '../progress/useProgress.ts';
import { Drawer } from './Drawer.tsx';
import { LessonNav } from './LessonNav.tsx';
import { MobileToc, Toc, useActiveHeading, useTocHeaders } from './Toc.tsx';
import { setLessonDrawerOpen, useLessonDrawerOpen } from './ui-state.ts';
import './lesson-layout.css';

/** 课文页布局：左侧执行轨迹、中间正文、右侧目录；手机上侧栏收进抽屉、目录收成一行 */
export function LessonLayout() {
  const { frontmatter } = useFrontmatter();
  const context = resolveLessonContext(frontmatter);
  const drawerOpen = useLessonDrawerOpen();
  const { visit } = useProgress();
  const lessonId = context?.lesson.id;
  // 阅读位置只算一次，桌面目录和手机目录共用
  const tocHeaders = useTocHeaders();
  const activeHeading = useActiveHeading(tocHeaders);

  useEffect(() => {
    if (lessonId) visit(lessonId);
    setLessonDrawerOpen(false);
  }, [lessonId, visit]);

  if (!context) {
    // 没有课程编号的文档页（如作者指南）只显示正文
    return (
      <div className="mll-lesson-layout mll-lesson-layout--plain">
        <main className="mll-lesson-main" id="mll-main">
          <article className="mll-article mll-prose">
            <DocContent components={lessonMdxComponents} />
          </article>
        </main>
      </div>
    );
  }

  return (
    <div className="mll-lesson-layout">
      <aside className="mll-lesson-sidebar">
        <LessonNav stage={context.stage} currentLessonId={context.lesson.id} />
      </aside>
      <main className="mll-lesson-main" id="mll-main">
        <div className="mll-lesson-columns">
          <article className="mll-article">
            <LessonHeader context={context} />
            <MobileToc headers={tocHeaders} activeId={activeHeading} />
            <GoalsPanel context={context} />
            <div className="mll-prose">
              <DocContent components={lessonMdxComponents} />
            </div>
            <LessonFooter context={context} />
          </article>
          <aside className="mll-lesson-toc">
            <Toc headers={tocHeaders} activeId={activeHeading} />
          </aside>
        </div>
      </main>
      <Drawer open={drawerOpen} title="课程列表" onClose={() => setLessonDrawerOpen(false)}>
        <LessonNav stage={context.stage} currentLessonId={context.lesson.id} />
      </Drawer>
    </div>
  );
}
