import { Link } from '@rspress/core/theme';
import { useState } from 'react';
import { HomeCTA } from '../components/pages/HomeCTA.tsx';
import { LessonList } from '../components/pages/LessonRow.tsx';
import { Milestone } from '../components/pages/Milestone.tsx';
import {
  currentLessonId,
  currentStageId,
  lessonStatus,
  milestoneLabel,
  publishedLessonGroups,
  roadmapEntries,
} from '../components/pages/page-logic.ts';
import { SiteFooter } from '../components/pages/SiteFooter.tsx';
import { StageMini, StageMiniBranch } from '../components/pages/StageMini.tsx';
import { Icon } from '../icons/Icon.tsx';
import { homeAction, siteProgress, type CompletedMap, type HomeAction } from '../lib/curriculum.ts';
import { curriculum, ROADMAP_HREF } from '../lib/data.ts';
import { useProgress } from '../progress/useProgress.ts';
import './home.css';

const MAIN_STAGE_COUNT = curriculum.stages.filter((stage) => !stage.optional).length;
const PUBLISHED_LESSON_GROUPS = publishedLessonGroups(curriculum);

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

interface PublishedLessonsProps {
  action: HomeAction;
  completed: CompletedMap;
  lastVisited: string | undefined;
}

function PublishedLessons({ action, completed, lastVisited }: PublishedLessonsProps) {
  const [opened, setOpened] = useState<ReadonlySet<string>>();
  const defaultStage =
    action.kind === 'start' || action.kind === 'continue' ? action.lesson.stage : undefined;
  const current = currentLessonId(curriculum, completed, lastVisited);
  const currentStage = currentStageId(action);

  function setStageOpen(id: string, isOpen: boolean) {
    setOpened((previous) => {
      // 第一次手动开合时记下当前展开组，本次访问后续都按手动选择显示。
      const next = new Set(previous ?? (defaultStage === undefined ? [] : [defaultStage]));
      if (isOpen) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <section className="mll-home-lessons" aria-labelledby="mll-home-lessons-title">
      <div className="mll-home-lessons__inner">
        <div className="mll-home-lessons__intro">
          <h2 id="mll-home-lessons-title" className="mll-home-lessons__title">
            已上线的课程
          </h2>
          <p className="mll-home-lessons__desc">
            按阶段展开课程。还在编写的课程可在学习路线里查看。
          </p>
        </div>
        <div className="mll-home-lessons__groups">
          {PUBLISHED_LESSON_GROUPS.length > 0 ? (
            PUBLISHED_LESSON_GROUPS.map(({ stage, lessons, total }) => {
              const statuses = lessons.map((lesson) => lessonStatus(lesson, completed, current));
              const done = statuses.filter((status) => status === 'done').length;
              const count = `${done} / ${total}`;
              const isOpen = opened?.has(stage.id) ?? stage.id === defaultStage;
              const isCurrent = stage.id === currentStage;
              return (
                <details
                  key={stage.id}
                  className="mll-home-lessons__group"
                  open={isOpen}
                  suppressHydrationWarning
                  ref={(details) => {
                    // 浏览器可在 React 接管前开合，保留已经变更的 open 状态。
                    if (details && details.open !== isOpen) setStageOpen(stage.id, details.open);
                  }}
                  onToggle={(event) => {
                    const { open } = event.currentTarget;
                    // React 同步默认展开组时也会有 toggle 事件。
                    if (open !== isOpen) setStageOpen(stage.id, open);
                  }}
                >
                  <summary
                    className="mll-home-lessons__summary"
                    aria-current={isCurrent ? 'step' : undefined}
                  >
                    <span className="mll-home-lessons__stage">
                      {stage.optional ? `${stage.id} 组` : `阶段 ${stage.id}`}
                    </span>
                    <span className="mll-home-lessons__heading">
                      <span className="mll-home-lessons__name">{stage.title}</span>
                      {isCurrent && <span className="mll-home-lessons__current">当前</span>}
                    </span>
                    <span className="mll-home-lessons__count">
                      <span className="mll-only-desktop">已完成 {count}</span>
                      <span className="mll-only-mobile">
                        <span className="mll-visually-hidden">已完成 </span>
                        {count}
                      </span>
                    </span>
                    <Icon className="mll-home-lessons__chevron" name="chevron-right" />
                  </summary>
                  <LessonList
                    className="mll-home-lessons__list"
                    lessons={lessons}
                    statuses={statuses}
                  />
                </details>
              );
            })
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
        <PublishedLessons action={action} completed={completed} lastVisited={lastVisited} />
      </main>
      <SiteFooter />
    </div>
  );
}
