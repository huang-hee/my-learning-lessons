// 页面用的纯逻辑：状态判断与文案集中在这里，组件只负责渲染，便于单测覆盖各种进度组合
import type { Curriculum, Lesson, Milestone, Stage } from '@mll/curriculum';
import {
  homeAction,
  stageLessons,
  stageProgress,
  type CompletedMap,
  type HomeAction,
  type SiteProgress,
  type StageProgress,
} from '../../lib/curriculum.ts';

export type TraceStatus = 'done' | 'current' | 'todo' | 'draft';

export const TRACE_STATUS_TEXT: Record<TraceStatus, string> = {
  done: '已完成',
  current: '当前',
  todo: '未学',
  draft: '编写中',
};

const isPublished = (lesson: Lesson) => lesson.status === 'published';
const isDone = (completed: CompletedMap, id: string) => Object.hasOwn(completed, id);

/** 「当前」只认上次访问且还没完成的已上线课程：标成「上次学到这里」要名副其实 */
export function currentLessonId(
  curriculum: Curriculum,
  completed: CompletedMap,
  lastVisited: string | undefined,
): string | undefined {
  if (lastVisited === undefined || isDone(completed, lastVisited)) return undefined;
  const lesson = curriculum.lessons.find((item) => item.id === lastVisited);
  return lesson && isPublished(lesson) ? lesson.id : undefined;
}

export function lessonStatus(
  lesson: Lesson,
  completed: CompletedMap,
  currentId: string | undefined,
): TraceStatus {
  if (!isPublished(lesson)) return 'draft';
  if (isDone(completed, lesson.id)) return 'done';
  return lesson.id === currentId ? 'current' : 'todo';
}

/** 首页只列已上线课程，阶段总节数仍计入编写中的课程。 */
export function publishedLessonGroups(curriculum: Curriculum) {
  return curriculum.stages.flatMap((stage) => {
    const all = stageLessons(curriculum, stage.id);
    const lessons = all.filter(isPublished);
    return lessons.length > 0 ? [{ stage, lessons, total: all.length }] : [];
  });
}

/** 首页「继续学习」指向的阶段即当前阶段；没有进度时没有当前阶段 */
export function currentStageId(action: HomeAction): string | undefined {
  return action.kind === 'continue' ? action.lesson.stage : undefined;
}

/** 整阶段编写中收起为一行；全部节数都完成才算完成（编写中的课没完成，阶段就没学完） */
export function stageStatus(progress: StageProgress, isCurrent: boolean): TraceStatus {
  if (progress.published === 0) return 'draft';
  if (progress.total > 0 && progress.done === progress.total) return 'done';
  return isCurrent ? 'current' : 'todo';
}

/** 里程碑紧随所在阶段：该阶段全部完成即达成 */
export function milestoneReached(
  curriculum: Curriculum,
  milestone: Milestone,
  completed: CompletedMap,
): boolean {
  const progress = stageProgress(curriculum, milestone.afterStage, completed);
  return progress.total > 0 && progress.done === progress.total;
}

/**
 * 轨迹线的第 i 段连接第 i 项和第 i+1 项：前一项已完成、后一项已完成或正在学时才算走过。
 * 返回长度为 statuses.length - 1。
 */
export function traceSegments(statuses: readonly TraceStatus[]): boolean[] {
  return statuses.slice(0, -1).map((status, index) => {
    const next = statuses[index + 1];
    return status === 'done' && (next === 'done' || next === 'current');
  });
}

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 1 → 一、10 → 十、12 → 十二；里程碑只有个位数，留出余量即可 */
export function chineseNumber(value: number): string {
  if (value <= 10) return CHINESE_DIGITS[value] ?? String(value);
  if (value < 20) return `十${CHINESE_DIGITS[value - 10] ?? ''}`;
  return String(value);
}

export function milestoneLabel(curriculum: Curriculum, milestone: Milestone): string {
  const index = curriculum.milestones.findIndex((item) => item.id === milestone.id);
  return `里程碑${chineseNumber(index + 1)}`;
}

export function stageMilestone(curriculum: Curriculum, stageId: string): Milestone | undefined {
  return curriculum.milestones.find((milestone) => milestone.afterStage === stageId);
}

export function siteProgressLabel({ done, published, total }: SiteProgress): string {
  return `已完成 ${done} 节，已上线 ${published} 节，共 ${total} 节`;
}

/** 阶段节数说明：「5 节，编写中」「14 节，已上线 1 节」「14 节，已全部上线」 */
export function stageMetaText({ total, published }: StageProgress): string {
  if (published === 0) return `${total} 节，编写中`;
  if (published >= total) return `${total} 节，已全部上线`;
  return `${total} 节，已上线 ${published} 节`;
}

/** 手机上首页轨迹空间不够，只留关键数字 */
export function stageMetaCompact({ total, published }: StageProgress): string {
  if (published === 0) return '编写中';
  return `已上线 ${published} / ${total}`;
}

/**
 * 阶段进度文案。withPublished 为 true 时补上上线情况（阶段页、手机路线图），
 * 整阶段编写中时写明「编写中」。
 */
export function stageProgressLabel(
  { done, total, published }: StageProgress,
  withPublished: boolean,
): string {
  const base = `已完成 ${done} / ${total}`;
  if (published === 0) return `${base}，编写中`;
  if (!withPublished) return base;
  if (published >= total) return `${base}，已全部上线`;
  return `${base}，已上线 ${published} 节`;
}

export type StageAction =
  | { kind: 'start'; lesson: Lesson }
  | { kind: 'continue'; lesson: Lesson }
  | { kind: 'allDone' }
  /** 整个阶段都在编写中，没有可进入的课 */
  | { kind: 'none' };

/** 阶段页主按钮：优先回到上次访问的本阶段课程，否则进入本阶段第一节没完成的已上线课程 */
export function stageAction(
  curriculum: Curriculum,
  stageId: string,
  completed: CompletedMap,
  lastVisited: string | undefined,
): StageAction {
  const published = stageLessons(curriculum, stageId).filter(isPublished);
  if (published.length === 0) return { kind: 'none' };
  const pending = published.filter((lesson) => !isDone(completed, lesson.id));
  const nextPending = pending[0];
  if (!nextPending) return { kind: 'allDone' };
  const visited = pending.find((lesson) => lesson.id === lastVisited);
  if (visited) return { kind: 'continue', lesson: visited };
  const started = published.some((lesson) => isDone(completed, lesson.id));
  return { kind: started ? 'continue' : 'start', lesson: nextPending };
}

/** 首页主按钮下方的说明，写明按钮会进入哪一节 */
export function homeActionNote(action: HomeAction, lastVisited: string | undefined): string {
  switch (action.kind) {
    case 'start':
      return `从第一节已上线的课开始：${action.lesson.id} ${action.lesson.title}`;
    case 'continue':
      return action.lesson.id === lastVisited
        ? `上次学到：${action.lesson.id} ${action.lesson.title}`
        : `接下来学：${action.lesson.id} ${action.lesson.title}`;
    case 'allDone':
      return '新课程上线后，会出现在学习路线里并标为未学。';
    case 'none':
      return '课程正在编写中，第一节上线后可以从这里开始学习。';
  }
}

export type RoadmapItem =
  | { type: 'stage'; stage: Stage }
  | { type: 'branch'; stage: Stage }
  | { type: 'milestone'; milestone: Milestone };

/** 路线图的轨迹顺序：主线阶段按总表顺序，补课组作为旁支，里程碑紧跟在所在阶段之后 */
export function roadmapItems(curriculum: Curriculum): RoadmapItem[] {
  const items: RoadmapItem[] = [];
  for (const stage of curriculum.stages) {
    if (stage.optional) {
      items.push({ type: 'branch', stage });
      continue;
    }
    items.push({ type: 'stage', stage });
    for (const milestone of curriculum.milestones) {
      if (milestone.afterStage === stage.id) items.push({ type: 'milestone', milestone });
    }
  }
  return items;
}

export interface RoadmapEntry {
  item: RoadmapItem;
  status: TraceStatus;
  progress?: StageProgress;
  /** 主线上进入这一项的线段是否走过；旁支取它所在位置的主线状态 */
  lineTopDone: boolean;
  lineBottomDone: boolean;
}

/** 给路线图每一项算状态和上下线段：旁支不参与主线的连线判断 */
export function roadmapEntries(
  curriculum: Curriculum,
  completed: CompletedMap,
  lastVisited: string | undefined,
): RoadmapEntry[] {
  const currentStage = currentStageId(homeAction(curriculum, completed, lastVisited));
  const items = roadmapItems(curriculum);
  const entries = items.map((item): Omit<RoadmapEntry, 'lineTopDone' | 'lineBottomDone'> => {
    if (item.type === 'milestone') {
      return {
        item,
        status: milestoneReached(curriculum, item.milestone, completed) ? 'done' : 'todo',
      };
    }
    const progress = stageProgress(curriculum, item.stage.id, completed);
    return { item, progress, status: stageStatus(progress, item.stage.id === currentStage) };
  });

  const mainIndexes = entries.flatMap((entry, index) =>
    entry.item.type === 'branch' ? [] : [index],
  );
  const segments = traceSegments(mainIndexes.map((index) => entries[index]?.status ?? 'todo'));
  const topDone = new Map<number, boolean>();
  const bottomDone = new Map<number, boolean>();
  mainIndexes.forEach((entryIndex, position) => {
    topDone.set(entryIndex, position > 0 && segments[position - 1] === true);
    bottomDone.set(entryIndex, segments[position] === true);
  });

  return entries.map((entry, index) => {
    if (entry.item.type !== 'branch') {
      return {
        ...entry,
        lineTopDone: topDone.get(index) ?? false,
        lineBottomDone: bottomDone.get(index) ?? false,
      };
    }
    // 旁支所在位置的主线：取它前面最近一个主线项的下行线段
    const previousMain = mainIndexes.filter((mainIndex) => mainIndex < index).at(-1);
    const passed = previousMain === undefined ? false : (bottomDone.get(previousMain) ?? false);
    return { ...entry, lineTopDone: passed, lineBottomDone: passed };
  });
}

/** 阶段页底部的上一阶段 / 下一阶段：主线阶段之间跳过补课组；补课组前后接它在总表里的邻居 */
export function adjacentStages(
  curriculum: Curriculum,
  stageId: string,
): { prev?: Stage | undefined; next?: Stage | undefined } {
  const { stages } = curriculum;
  const index = stages.findIndex((stage) => stage.id === stageId);
  const stage = stages[index];
  if (!stage) return {};
  if (stage.optional) return { prev: stages[index - 1], next: stages[index + 1] };
  const main = stages.filter((item) => !item.optional);
  const mainIndex = main.findIndex((item) => item.id === stageId);
  return { prev: main[mainIndex - 1], next: main[mainIndex + 1] };
}

/** 阶段全称：主线为「阶段 1 · 流式 Agent 界面」，补课组只有名称 */
export function stageHeading(stage: Stage): string {
  return stage.optional ? stage.title : `阶段 ${stage.id} · ${stage.title}`;
}
