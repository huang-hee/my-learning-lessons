import { Breadcrumb } from '../components/pages/Breadcrumb.tsx';
import { LessonList } from '../components/pages/LessonRow.tsx';
import { LinkButton } from '../components/pages/LinkButton.tsx';
import { currentLessonId, lessonStatus, stageHeading } from '../components/pages/page-logic.ts';
import { SiteFooter } from '../components/pages/SiteFooter.tsx';
import { stageLessons } from '../lib/curriculum.ts';
import {
  curriculum,
  getLesson,
  getStage,
  ROADMAP_HREF,
  stageHref,
  stageLabel,
} from '../lib/data.ts';
import { useProgress } from '../progress/useProgress.ts';
import NotFoundPage from './NotFoundPage.tsx';
import './stage.css';
import './writing.css';

/** 编写中的课程地址：说明这节课会讲什么、练习做什么，并给出回阶段页的入口 */
export default function WritingPage({ lessonId }: { lessonId: string }) {
  const { completed, lastVisited } = useProgress();
  const lesson = getLesson(lessonId);
  const stage = lesson && getStage(lesson.stage);
  if (!lesson || !stage) return <NotFoundPage />;

  const online = stageLessons(curriculum, stage.id).filter((item) => item.status === 'published');
  const current = currentLessonId(curriculum, completed, lastVisited);
  const statuses = online.map((item) => lessonStatus(item, completed, current));

  return (
    <div className="mll-page mll-writing">
      <main id="mll-main" className="mll-page__main mll-writing__body" tabIndex={-1}>
        <div className="mll-writing__content">
          <header className="mll-writing__header">
            <Breadcrumb
              items={[
                { label: '学习路线', href: ROADMAP_HREF },
                { label: stageHeading(stage), href: stageHref(stage) },
                { label: lesson.id },
              ]}
            />
            <h1 className="mll-page-title">
              {lesson.id} {lesson.title}
            </h1>
            <p className="mll-writing__status">
              <span className="mll-writing__node" aria-hidden="true" />
              这节课还在编写中
            </p>
          </header>
          <section className="mll-writing__panel" aria-label="课程大纲">
            <p className="mll-writing__intro">
              内容写好后会在学习路线和阶段页上线，标为「未学」。下面是这节课的大纲。
            </p>
            <div className="mll-writing__outline">
              <h2 className="mll-writing__outline-title">这节课会讲什么</h2>
              <p className="mll-writing__outline-text">{lesson.summary}</p>
            </div>
            <div className="mll-writing__outline">
              <h2 className="mll-writing__outline-title">练习做什么</h2>
              <p className="mll-writing__outline-text">{lesson.deliverable}</p>
            </div>
          </section>
          {online.length > 0 && (
            <section className="mll-writing__online" aria-labelledby="mll-writing-online">
              <h2 id="mll-writing-online" className="mll-writing__online-title">
                本阶段已上线的课程
              </h2>
              <LessonList lessons={online} statuses={statuses} />
            </section>
          )}
          <div className="mll-page-actions">
            <LinkButton href={stageHref(stage)} icon="arrow-left">
              回到{stageLabel(stage)}
            </LinkButton>
            <LinkButton href={ROADMAP_HREF} variant="secondary" icon="map">
              查看学习路线
            </LinkButton>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
