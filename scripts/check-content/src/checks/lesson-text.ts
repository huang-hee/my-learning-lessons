import { readFileSync } from 'node:fs';
import { expectedStageSlug } from '@mll/curriculum';
import {
  binaryTag,
  CORE_SCHEMA,
  loadAll,
  mergeTag,
  omapTag,
  pairsTag,
  setTag,
  timestampTag,
} from 'js-yaml';
import { DOCS_DIR, listCodeDirs, listTexts, LESSONS_DIR } from '../lesson-files.ts';
import type { CheckIssue, ContentCheck } from '../types.ts';

// Rspress 的 YAML 支持合并键和时间戳等额外类型。
const frontmatterSchema = CORE_SCHEMA.withTags(
  binaryTag,
  mergeTag,
  omapTag,
  pairsTag,
  setTag,
  timestampTag,
);
const FRONTMATTER = /^\uFEFF?---(?:[ \t]*ya?ml)?[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?=\r?\n|$)/;

function lessonIdProblem(source: string, expectedId: string): string | undefined {
  const example = `lesson: '${expectedId}'`;
  const yaml = FRONTMATTER.exec(source)?.[1] ?? '';
  let frontmatter: unknown;
  try {
    [frontmatter] = loadAll(yaml, { schema: frontmatterSchema });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return `frontmatter YAML 无法解析，请修正后填写 ${example}：${detail}`;
  }
  const id =
    typeof frontmatter === 'object' && frontmatter !== null && Object.hasOwn(frontmatter, 'lesson')
      ? (frontmatter as { lesson: unknown }).lesson
      : undefined;
  if (id === undefined) return `课文头部缺少 lesson，请填写 ${example}`;
  if (typeof id !== 'string') return `lesson 必须是字符串，请填写 ${example}`;
  if (id !== expectedId) return `lesson「${id}」与本课编号不一致，请填写 ${example}`;
  return undefined;
}

/**
 * 课文（site/docs/<阶段>/<课程>/）与课程代码（lessons/<阶段>/<课程>/）一一对应：
 * - 每篇课文都对应总表里一节已上线的课程，并且有同名的课程目录；
 * - 已上线课文的 lesson 是与课程总表对应的字符串编号；
 * - 编写中的课程不能有课文，站点会为它生成「编写中」页面，两者会冲突；
 * - 已上线的课程都要有课文。
 * 编写中的课程允许先有代码、后有课文。
 */
export const lessonTextCheck: ContentCheck = {
  name: '课文目录与课程目录一一对应',
  run({ repoRoot, curriculum }) {
    // site/docs 不存在也照常检查：有已上线的课程，就一定要有课文，下面会逐节报出缺失
    const texts = listTexts(repoRoot) ?? [];
    if (texts.length === 0 && !curriculum.lessons.some((lesson) => lesson.status === 'published')) {
      return { nothingToCheck: '总表里还没有已上线的课程' };
    }

    const issues: CheckIssue[] = [];
    const bySlug = new Map(curriculum.lessons.map((lesson) => [lesson.slug, lesson]));
    const codeDirs = new Set(
      (listCodeDirs(repoRoot) ?? []).map((dir) => `${dir.stageSlug}/${dir.slug}`),
    );
    const textDirs = new Set(texts.map((text) => `${text.stageSlug}/${text.slug}`));

    for (const text of texts) {
      const lesson = bySlug.get(text.slug);
      if (lesson === undefined) {
        issues.push({
          location: text.file,
          message: `课程总表里没有目录名为「${text.slug}」的课程`,
        });
        continue;
      }
      const stageSlug = expectedStageSlug(lesson.stage);
      if (text.stageSlug !== stageSlug) {
        issues.push({
          location: text.file,
          message: `「${lesson.id}」的课文应放在 ${DOCS_DIR}/${stageSlug}/ 下`,
        });
        continue;
      }
      if (lesson.status === 'writing') {
        issues.push({
          location: text.file,
          message: `「${lesson.id}」还在编写中，不应有课文：站点会为它生成「编写中」页面。上线时先把总表里的状态改为 published`,
        });
      } else {
        const message = lessonIdProblem(readFileSync(text.fileAbsolute, 'utf8'), lesson.id);
        if (message !== undefined) issues.push({ location: text.file, message });
      }
      if (!codeDirs.has(`${stageSlug}/${lesson.slug}`)) {
        issues.push({
          location: text.file,
          message: `没有对应的课程目录 ${LESSONS_DIR}/${stageSlug}/${lesson.slug}`,
        });
      }
    }

    for (const lesson of curriculum.lessons) {
      const key = `${expectedStageSlug(lesson.stage)}/${lesson.slug}`;
      if (lesson.status === 'published' && !textDirs.has(key)) {
        issues.push({
          location: `${DOCS_DIR}/${key}`,
          message: `「${lesson.id} ${lesson.title}」已上线，但没有课文（index.mdx）`,
        });
      }
    }
    return issues;
  },
};
