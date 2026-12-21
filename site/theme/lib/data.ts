// 课程总表数据：直接引入 JSON，构建时已在 rspress.config.ts 里用 @mll/curriculum 校验过
import type { Curriculum, Lesson, Stage } from '@mll/curriculum';
import data from '../../../curriculum/curriculum.json';
import { lessonPath, stagePath } from './curriculum.ts';

export const curriculum = data as unknown as Curriculum;

export const mainStages = curriculum.stages.filter((stage) => !stage.optional);
export const mainStageRange = `${mainStages[0]?.id} → ${mainStages.at(-1)?.id}`;

const stageById = new Map(curriculum.stages.map((stage) => [stage.id, stage]));
const lessonById = new Map(curriculum.lessons.map((lesson) => [lesson.id, lesson]));

export function getStage(stageId: string): Stage | undefined {
  return stageById.get(stageId);
}

export function getStageBySlug(slug: string): Stage | undefined {
  return curriculum.stages.find((stage) => stage.slug === slug);
}

export function getLesson(lessonId: string): Lesson | undefined {
  return lessonById.get(lessonId);
}

export function lessonHref(lesson: Lesson): string {
  return lessonPath(lesson, curriculum.stages);
}

export function stageHref(stage: Stage): string {
  return stagePath(stage);
}

/** 阶段在页面上的称呼：主线为「阶段 N」，补课组为「按需补课」 */
export function stageLabel(stage: Stage): string {
  return stage.optional ? stage.title : `阶段 ${stage.id}`;
}

/** 进度条的读屏名称，说明是哪个阶段的进度：「阶段 2 学习进度」「按需补课学习进度」 */
export function stageProgressName(stage: Stage): string {
  return stage.optional ? `${stage.title}学习进度` : `阶段 ${stage.id} 学习进度`;
}

export const ROADMAP_HREF = '/roadmap/';
export const REPO_URL = 'https://github.com/huang-hee/my-learning-lessons';
export const SITE_TITLE = '全栈 Agent 工程师教程';
