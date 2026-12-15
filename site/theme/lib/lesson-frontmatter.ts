import type { Lesson, Stage } from '@mll/curriculum';
import { getLesson, getStage } from './data.ts';

/** 课文 frontmatter：标题、阶段等都从课程总表取，课文只写总表没有的内容 */
export interface LessonFrontmatter {
  /** 课程编号，必填，如 "1.7" */
  lesson?: string;
  /** 语言标识，显示在标题下方，如 react、node、python */
  language?: string;
  /** 学习目标，每条一句 */
  goals?: string[];
  /** 前置课程编号 */
  prerequisites?: string[];
}

export interface LessonContext {
  lesson: Lesson;
  stage: Stage;
  language?: string;
  goals: string[];
  prerequisites: Lesson[];
}

export function resolveLessonContext(
  frontmatter: Record<string, unknown>,
): LessonContext | undefined {
  const fm = frontmatter as LessonFrontmatter;
  // 只认字符串：不加引号的 1.10 会被 YAML 读成数字 1.1，构建时已报错，这里不再做转换
  const lesson = typeof fm.lesson === 'string' ? getLesson(fm.lesson) : undefined;
  const stage = lesson ? getStage(lesson.stage) : undefined;
  if (!lesson || !stage) return undefined;
  return {
    lesson,
    stage,
    language: fm.language,
    goals: Array.isArray(fm.goals) ? fm.goals.map(String) : [],
    prerequisites: (Array.isArray(fm.prerequisites) ? fm.prerequisites : [])
      .map((id) => getLesson(String(id)))
      .filter((item): item is Lesson => item !== undefined),
  };
}
