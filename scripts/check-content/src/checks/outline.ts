import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LESSON_ID_PATTERN, type Curriculum } from '@mll/curriculum';
import type { CheckIssue, ContentCheck } from '../types.ts';

export const OUTLINE_PATH = 'docs/02-课程大纲.md';

export interface OutlineLesson {
  id: string;
  title: string;
}

/** 从课程大纲的「课程清单」各表格中取出编号和课名，保持文中顺序。 */
export function parseOutlineLessons(markdown: string): OutlineLesson[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+课程清单\s*$/.test(line));
  if (start === -1) return [];

  const lessons: OutlineLesson[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (!line.trimStart().startsWith('|')) continue;
    const [id, title] = line
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((cell) => cell.trim());
    if (id !== undefined && title !== undefined && LESSON_ID_PATTERN.test(id)) {
      lessons.push({ id, title });
    }
  }
  return lessons;
}

/** 总表与大纲逐节比对：缺课、多课、课名不同、顺序不同。 */
export function compareWithOutline(
  curriculum: Curriculum,
  outline: readonly OutlineLesson[],
): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const outlineTitles = new Map(outline.map((lesson) => [lesson.id, lesson.title]));
  const curriculumIds = new Set(curriculum.lessons.map((lesson) => lesson.id));

  for (const lesson of outline) {
    if (!curriculumIds.has(lesson.id)) {
      issues.push({ location: OUTLINE_PATH, message: `大纲里的「${lesson.id}」不在总表中` });
    }
  }

  curriculum.lessons.forEach((lesson, index) => {
    const location = `lessons[${index}]`;
    const title = outlineTitles.get(lesson.id);
    if (title === undefined) {
      issues.push({ location, message: `「${lesson.id}」不在课程大纲中` });
    } else if (title !== lesson.title) {
      issues.push({
        location: `${location}.title`,
        message: `「${lesson.id}」课名与大纲不一致：总表为「${lesson.title}」，大纲为「${title}」`,
      });
    }
  });

  // 缺课、多课时顺序必然错位，只在编号集合一致时比顺序，避免同一个问题报两遍
  if (issues.some((issue) => !issue.location.endsWith('.title'))) return issues;
  const mismatch = curriculum.lessons.findIndex(
    (lesson, index) => lesson.id !== outline[index]?.id,
  );
  if (mismatch !== -1) {
    issues.push({
      location: `lessons[${mismatch}]`,
      message: `顺序与大纲不一致：这里在大纲中是「${outline[mismatch]?.id}」，总表中是「${curriculum.lessons[mismatch]?.id}」`,
    });
  }
  return issues;
}

export const outlineCheck: ContentCheck = {
  name: '总表与课程大纲的编号、课名一致',
  run({ repoRoot, curriculum }) {
    const outline = parseOutlineLessons(readFileSync(join(repoRoot, OUTLINE_PATH), 'utf8'));
    if (outline.length === 0) {
      return [{ location: OUTLINE_PATH, message: '没有找到「课程清单」里的课程表格' }];
    }
    return compareWithOutline(curriculum, outline);
  },
};
