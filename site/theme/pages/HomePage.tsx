import { Link } from '@rspress/core/theme';
import { HomeCTA } from '../components/pages/HomeCTA.tsx';
import { LessonList } from '../components/pages/LessonRow.tsx';
import { Milestone } from '../components/pages/Milestone.tsx';
import {
  currentLessonId,
  lessonStatus,
  milestoneLabel,
  roadmapEntries,
} from '../components/pages/page-logic.ts';
import { SiteFooter } from '../components/pages/SiteFooter.tsx';
import { StageMini, StageMiniBranch } from '../components/pages/StageMini.tsx';
import { Icon } from '../icons/Icon.tsx';
import { homeAction, siteProgress } from '../lib/curriculum.ts';
import { curriculum, ROADMAP_HREF } from '../lib/data.ts';
import { useProgress } from '../progress/useProgress.ts';
import './home.css';

const MAIN_STAGE_COUNT = curriculum.stages.filter((stage) => !stage.optional).length;
const PUBLISHED_LESSONS = curriculum.lessons.filter((lesson) => lesson.status === 'published');

const DIRECTIONS = [
  {
    name: 'Agent 平台前端',
    desc: 'React / TypeScript 复杂应用、流式通信、长任务、过程可视化、桌面端、监控',
  },
  {
    name: '前线部署工程师（FDE）',
    desc: 'Python 全栈、Agent / RAG / MCP、系统集成、Docker 部署、把业务需求变成方案',
  },
];

const STEPS = [
  { name: '读课文', desc: '配图讲原理，分步写代码' },
  { name: '本地练习', desc: '用命令开始和判题' },
  { name: '标记完成', desc: '进度存在本机浏览器' },
];

function CourseTrace() {
  const { completed, lastVisited } = useProgress();
  const entries = roadmapEntries(curriculum, completed, lastVisited);
  const lastMain = entries.findLastIndex((entry) => entry.item.type !== 'branch');
  return (
    <section className="mll-home-trace" aria-labelledby="mll-home-trace-title">
      <div className="mll-home-trace__header">
        <h2 id="mll-home-trace-title" className="mll-home-trace__title">
          课程轨迹
        </h2>
        <p className="mll-home-trace__hint">主线 0 → 11，R 为补课旁支</p>
      </div>
      <ol className="mll-home-trace__list">
        {entries.map((entry, index) => {
          const { item } = entry;
          const lines = {
            lineTop: index > 0,
            lineBottom: index < lastMain,
            lineTopDone: entry.lineTopDone,
            lineBottomDone: entry.lineBottomDone,
          };
          if (item.type === 'milestone') {
            return (
              <Milestone
                key={item.milestone.id}
                size="compact"
                label={milestoneLabel(curriculum, item.milestone)}
                name={item.milestone.title}
                reached={entry.status === 'done'}
                {...lines}
              />
            );
          }
          if (!entry.progress) return null;
          if (item.type === 'branch') {
            return (
              <StageMiniBranch
                key={item.stage.id}
                stage={item.stage}
                progress={entry.progress}
                passed={entry.lineBottomDone}
              />
            );
          }
          return (
            <StageMini
              key={item.stage.id}
              stage={item.stage}
              progress={entry.progress}
              status={entry.status}
              {...lines}
            />
          );
        })}
      </ol>
      <Link className="mll-home-trace__link" href={ROADMAP_HREF}>
        查看完整学习路线
        <Icon name="chevron-right" />
      </Link>
    </section>
  );
}

function PublishedLessons() {
  const { completed, lastVisited } = useProgress();
  const current = currentLessonId(curriculum, completed, lastVisited);
  const statuses = PUBLISHED_LESSONS.map((lesson) => lessonStatus(lesson, completed, current));
  return (
    <section className="mll-home-lessons" aria-labelledby="mll-home-lessons-title">
      <div className="mll-home-lessons__inner">
        <div className="mll-home-lessons__intro">
          <h2 id="mll-home-lessons-title" className="mll-home-lessons__title">
            已上线的课程
          </h2>
          <p className="mll-home-lessons__desc">
            其余课程按阶段陆续上线，在学习路线里标为「编写中」。
          </p>
        </div>
        <div className="mll-home-lessons__card">
          {PUBLISHED_LESSONS.length > 0 ? (
            <LessonList lessons={PUBLISHED_LESSONS} statuses={statuses} />
          ) : (
            <p className="mll-home-lessons__empty">课程正在编写中，上线后会出现在这里。</p>
          )}
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  const { completed, lastVisited } = useProgress();
  const action = homeAction(curriculum, completed, lastVisited);
  const progress = siteProgress(curriculum, completed);
  return (
    <div className="mll-page mll-home">
      <main id="mll-main" className="mll-page__main" tabIndex={-1}>
        <div className="mll-home-hero">
          <div className="mll-home-hero__intro">
            <p className="mll-home-hero__eyebrow">
              中文图文课程 · {MAIN_STAGE_COUNT} 个阶段和按需补课 · 共 {curriculum.lessons.length} 节
            </p>
            <h1 className="mll-home-hero__title">
              从流式界面到上线交付，学会做一个完整的 Agent 产品
            </h1>
            <p className="mll-home-hero__lead">
              流式通信、RAG、Docker
              分开学完，仍然不知道怎么拼成能上线的产品。这套课程沿一条主线，把它们接成同一个 Agent
              工作台，每节课的代码都能在本地运行和自动判题。
            </p>
            <section className="mll-home-block" aria-labelledby="mll-home-start">
              <h2 id="mll-home-start" className="mll-home-block__label">
                从哪里开始
              </h2>
              <HomeCTA action={action} progress={progress} lastVisited={lastVisited} />
            </section>
            <section
              className="mll-home-block mll-home-block--loose"
              aria-labelledby="mll-home-goals"
            >
              <h2 id="mll-home-goals" className="mll-home-block__label">
                学完能做什么
              </h2>
              <ul className="mll-home-directions">
                {DIRECTIONS.map((direction) => (
                  <li key={direction.name} className="mll-home-direction">
                    <span className="mll-home-direction__name">{direction.name}</span>
                    <span className="mll-home-direction__desc">{direction.desc}</span>
                  </li>
                ))}
              </ul>
              <p className="mll-home-block__note">
                学完第 0～7 阶段，两个方向的核心能力全部覆盖；第 8～11 阶段完成 Rust、Java、Go
                与工作台总装。
              </p>
            </section>
            <section
              className="mll-home-block mll-home-block--loose"
              aria-labelledby="mll-home-steps"
            >
              <h2 id="mll-home-steps" className="mll-home-block__label">
                怎么学一节课
              </h2>
              <ol className="mll-home-steps">
                {STEPS.map((step) => (
                  <li key={step.name} className="mll-home-step">
                    <span className="mll-home-step__trace" aria-hidden="true">
                      <span className="mll-home-step__node" />
                      <span className="mll-home-step__line" />
                    </span>
                    <span className="mll-home-step__name">{step.name}</span>
                    <span className="mll-home-step__desc">{step.desc}</span>
                  </li>
                ))}
              </ol>
            </section>
          </div>
          <div className="mll-home-hero__trace">
            <CourseTrace />
          </div>
        </div>
        <PublishedLessons />
      </main>
      <SiteFooter />
    </div>
  );
}
