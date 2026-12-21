import { Milestone } from '../components/pages/Milestone.tsx';
import {
  milestoneLabel,
  roadmapEntries,
  siteProgressLabel,
} from '../components/pages/page-logic.ts';
import { SiteFooter } from '../components/pages/SiteFooter.tsx';
import { StageBranchRow, StageRow } from '../components/pages/StageRow.tsx';
import { MilestoneDiamond } from '../components/pages/Trace.tsx';
import { ProgressMeter } from '../components/ui/ProgressMeter.tsx';
import { siteProgress } from '../lib/curriculum.ts';
import { curriculum, mainStageRange } from '../lib/data.ts';
import { useProgress } from '../progress/useProgress.ts';
import './roadmap.css';

/** 补课组的用法说明：总表只有一句目标，路线图上需要讲清什么时候学、学完回哪里 */
const BRANCH_DESCRIPTION =
  '只在 0.3 TypeScript 自测、0.4 React 自测有错题时学：按错题列出要补的章节，补完回到第 1 阶段。';

/** 里程碑在桌面上的补充说明（手机上放不下，只留「学完第 N 阶段」） */
const MILESTONE_DETAIL: Readonly<Record<string, string>> = {
  m3: '两个方向的核心能力全部覆盖',
  m4: '四门语言通过同一套契约测试',
};

function Legend() {
  return (
    <ul className="mll-roadmap-legend" aria-label="图例">
      <li>
        <span
          className="mll-roadmap-legend__dot mll-roadmap-legend__dot--done"
          aria-hidden="true"
        />
        已完成
      </li>
      <li>
        <span
          className="mll-roadmap-legend__dot mll-roadmap-legend__dot--current"
          aria-hidden="true"
        />
        当前
      </li>
      <li>
        <span
          className="mll-roadmap-legend__dot mll-roadmap-legend__dot--todo"
          aria-hidden="true"
        />
        未学
      </li>
      <li>
        <span
          className="mll-roadmap-legend__dot mll-roadmap-legend__dot--draft"
          aria-hidden="true"
        />
        编写中
      </li>
      <li>
        <MilestoneDiamond reached={false} size="md" />
        里程碑
      </li>
    </ul>
  );
}

export default function RoadmapPage() {
  const { completed, lastVisited } = useProgress();
  const progress = siteProgress(curriculum, completed);
  const entries = roadmapEntries(curriculum, completed, lastVisited);
  const lastMain = entries.findLastIndex((entry) => entry.item.type !== 'branch');

  return (
    <div className="mll-page mll-roadmap">
      <main id="mll-main" className="mll-page__main mll-roadmap__body" tabIndex={-1}>
        <header className="mll-roadmap__header">
          <h1 className="mll-page-title">学习路线</h1>
          <p className="mll-page-lead">
            主线按 {mainStageRange} 的顺序学，每个阶段结束都能做出一样东西。R 组是按需补课的旁支：第
            0 阶段的 TypeScript、React 自测有错题时，按错题补对应章节，补完回到主线。
          </p>
          <ProgressMeter
            className="mll-roadmap__meter"
            done={progress.done}
            published={progress.published}
            total={progress.total}
            label={siteProgressLabel(progress)}
            ariaLabel="全部课程学习进度"
          />
          <Legend />
        </header>
        <ol className="mll-roadmap__trace">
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
                  size="roadmap"
                  label={milestoneLabel(curriculum, item.milestone)}
                  name={item.milestone.title}
                  note={`学完第 ${item.milestone.afterStage} 阶段`}
                  detail={MILESTONE_DETAIL[item.milestone.id]}
                  reached={entry.status === 'done'}
                  {...lines}
                />
              );
            }
            if (!entry.progress) return null;
            if (item.type === 'branch') {
              return (
                <StageBranchRow
                  key={item.stage.id}
                  stage={item.stage}
                  progress={entry.progress}
                  passed={entry.lineBottomDone}
                  description={BRANCH_DESCRIPTION}
                />
              );
            }
            return (
              <StageRow
                key={item.stage.id}
                stage={item.stage}
                progress={entry.progress}
                status={entry.status}
                {...lines}
              />
            );
          })}
        </ol>
      </main>
      <SiteFooter />
    </div>
  );
}
