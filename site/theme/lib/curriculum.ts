// 只引入类型：@mll/curriculum 运行时带 zod，不能打进浏览器包
import type { Curriculum, Lesson, Stage } from '@mll/curriculum';

/** 课程编号 → 完成时间，与进度快照的 completed 同形 */
export type CompletedMap = Readonly<Record<string, string>>;

export interface AdjacentLessons {
  prev?: Lesson | undefined;
  next?: Lesson | undefined;
}

export interface StageProgress {
  done: number;
  /** 该阶段总节数，含编写中的课程 */
  total: number;
  published: number;
}

export interface SiteProgress {
  done: number;
  published: number;
  total: number;
}

export type HomeAction =
  | { kind: 'start'; lesson: Lesson }
  | { kind: 'continue'; lesson: Lesson }
  | { kind: 'allDone' }
  /** 总表里没有任何已上线课程，首页无处可去 */
  | { kind: 'none' };

const isPublished = (lesson: Lesson) => lesson.status === 'published';

const isDone = (completed: CompletedMap, lesson: Lesson) => Object.hasOwn(completed, lesson.id);

/** 只有已上线且标记过完成的课才算完成：编写中或不在总表里的编号不计入 */
const countDone = (lessons: readonly Lesson[], completed: CompletedMap) =>
  lessons.filter((lesson) => isPublished(lesson) && isDone(completed, lesson)).length;

/** 不带 base，交给 Rspress 的 Link 补 */
export function lessonPath(lesson: Lesson, stages: readonly Stage[]): string {
  const stage = stages.find((item) => item.id === lesson.stage);
  if (!stage) throw new Error(`课程 ${lesson.id} 的阶段 ${lesson.stage} 不在总表里`);
  return `/${stage.slug}/${lesson.slug}/`;
}

export function stagePath(stage: Stage): string {
  return `/stages/${stage.slug}/`;
}

/** 去掉查询串、锚点、.html、index 与首尾斜杠，只留路由段 */
function routeSegments(routePath: string): string[] {
  const pathname = routePath.split(/[?#]/, 1)[0] ?? '';
  return pathname
    .replace(/\.html$/, '')
    .replace(/\/index$/, '')
    .split('/')
    .filter(Boolean);
}

export function findLessonByPath(curriculum: Curriculum, routePath: string): Lesson | undefined {
  const segments = routeSegments(routePath);
  if (segments.length !== 2) return undefined;
  const [stageSlug, lessonSlug] = segments;
  const stage = curriculum.stages.find((item) => item.slug === stageSlug);
  if (!stage) return undefined;
  return curriculum.lessons.find((item) => item.stage === stage.id && item.slug === lessonSlug);
}

/** 按总表顺序取相邻课程，不跳过编写中的课：是否可点击由界面决定 */
export function adjacentLessons(curriculum: Curriculum, lessonId: string): AdjacentLessons {
  const index = curriculum.lessons.findIndex((lesson) => lesson.id === lessonId);
  if (index < 0) return {};
  return { prev: curriculum.lessons[index - 1], next: curriculum.lessons[index + 1] };
}

export function stageLessons(curriculum: Curriculum, stageId: string): Lesson[] {
  return curriculum.lessons.filter((lesson) => lesson.stage === stageId);
}

export function stageProgress(
  curriculum: Curriculum,
  stageId: string,
  completed: CompletedMap,
): StageProgress {
  const lessons = stageLessons(curriculum, stageId);
  return {
    done: countDone(lessons, completed),
    total: lessons.length,
    published: lessons.filter(isPublished).length,
  };
}

/** 全站口径：补课组也计入总数 */
export function siteProgress(curriculum: Curriculum, completed: CompletedMap): SiteProgress {
  const { lessons } = curriculum;
  return {
    done: countDone(lessons, completed),
    published: lessons.filter(isPublished).length,
    total: lessons.length,
  };
}

/** 首页主按钮（REQ-002）：开始学习 / 继续学习某一节 / 已完成全部上线课程 */
export function homeAction(
  curriculum: Curriculum,
  completed: CompletedMap,
  lastVisited: string | undefined,
): HomeAction {
  const published = curriculum.lessons.filter(isPublished);
  const first = published[0];
  if (!first) return { kind: 'none' };

  const pending = published.filter((lesson) => !isDone(completed, lesson));
  const nextPending = pending[0];
  if (!nextPending) return { kind: 'allDone' };

  // 不在总表里的编号按进度口径忽略，不能让一条脏数据把按钮变成「继续学习」
  const known = new Set(curriculum.lessons.map((lesson) => lesson.id));
  const visited = published.find((lesson) => lesson.id === lastVisited);
  const hasProgress = Object.keys(completed).some((id) => known.has(id)) || visited !== undefined;
  if (!hasProgress) return { kind: 'start', lesson: first };

  const resume = visited && !isDone(completed, visited) ? visited : nextPending;
  return { kind: 'continue', lesson: resume };
}
