import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Curriculum } from '@mll/curriculum';
import type { PageIndexInfo, RspressPlugin } from '@rspress/core';
import { addLessonCodeToSearch } from './lesson-search-content.ts';

interface CurriculumPagesOptions {
  curriculum: Curriculum;
  /** 页面组件所在目录（绝对路径），虚拟页面用绝对路径引入组件 */
  pagesDir: string;
  /** 课文目录（绝对路径），用于跳过已经有正文的编写中课程 */
  docDirectory: string;
}

/**
 * 课文 frontmatter 的 lesson 必须是字符串，且与所在目录对应。
 * YAML 会把不加引号的 1.10 读成数字 1.1，悄悄变成另一节课，所以不接受数字。
 */
export function validateLessonPage(
  frontmatter: Record<string, unknown>,
  relativePath: string,
  curriculum: Curriculum,
): void {
  if (!('lesson' in frontmatter)) return;
  const value = frontmatter['lesson'];
  const where = `[curriculum-pages] ${relativePath}`;
  if (typeof value !== 'string') {
    throw new Error(
      `${where}：lesson 要写成带引号的字符串，如 lesson: '1.10'（现在读到的是 ${JSON.stringify(value)}，` +
        '不加引号时 YAML 会把 1.10 当成数字 1.1）',
    );
  }
  const lesson = curriculum.lessons.find((item) => item.id === value);
  if (!lesson) throw new Error(`${where}：lesson「${value}」不在课程总表里`);
  const stage = curriculum.stages.find((item) => item.id === lesson.stage);
  const expected = `${stage?.slug ?? ''}/${lesson.slug}`;
  const actual = path.posix.dirname(relativePath.split(path.sep).join('/'));
  if (actual !== expected) {
    throw new Error(
      `${where}：lesson「${value}」的课文应放在 ${expected}/ 目录，与所在目录 ${actual}/ 不一致`,
    );
  }
}

const mdxPage = (frontmatter: Record<string, string | boolean>, body: string) =>
  [
    '---',
    ...Object.entries(frontmatter).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    '---',
    '',
    body,
    '',
  ].join('\n');

/**
 * 按课程总表生成阶段页和编写中页面：数量随总表变化，生成比手写文件更不容易与总表脱节。
 * 这些页面都不进搜索索引（search: false），搜索只覆盖已上线的课文。
 */
export function curriculumPages({
  curriculum,
  pagesDir,
  docDirectory,
}: CurriculumPagesOptions): RspressPlugin {
  const component = (name: string) => JSON.stringify(path.join(pagesDir, `${name}.tsx`));
  const hasLessonPage = (lesson: Curriculum['lessons'][number]) => {
    const stage = curriculum.stages.find((item) => item.id === lesson.stage);
    return Boolean(
      stage && existsSync(path.join(docDirectory, stage.slug, lesson.slug, 'index.mdx')),
    );
  };
  return {
    name: 'mll-curriculum-pages',
    addPages() {
      const stagePages = curriculum.stages.map((stage) => ({
        routePath: `/stages/${stage.slug}/`,
        content: mdxPage(
          { title: stage.title, description: stage.goal, pageType: 'custom', search: false },
          `import StagePage from ${component('StagePage')};\n\n<StagePage stageId=${JSON.stringify(stage.id)} />`,
        ),
      }));
      const writingPages = curriculum.lessons
        .filter((lesson) => lesson.status === 'writing' && !hasLessonPage(lesson))
        .map((lesson) => {
          const stage = curriculum.stages.find((item) => item.id === lesson.stage);
          return {
            routePath: `/${stage?.slug ?? lesson.stage}/${lesson.slug}/`,
            content: mdxPage(
              {
                title: lesson.title,
                description: `这节课还在编写中：${lesson.summary}`,
                pageType: 'custom',
                search: false,
              },
              `import WritingPage from ${component('WritingPage')};\n\n<WritingPage lessonId=${JSON.stringify(lesson.id)} />`,
            ),
          };
        });
      return [...stagePages, ...writingPages];
    },
    // 构建时校验每篇课文的 lesson 写法与所在目录
    extendPageData(pageData: PageIndexInfo) {
      validateLessonPage(pageData.frontmatter, pageData._relativePath, curriculum);
    },
    // 搜索只覆盖已上线的课文：其余页面（含 .tsx 页面里 frontmatter 读不到的情况）一律不进索引。
    // 课文只在 frontmatter 写课程编号，搜索结果的标题从总表补上（这个钩子在生成索引之前运行）
    async modifySearchIndexData(pages: PageIndexInfo[]) {
      await Promise.all(
        pages.map(async (page) => {
          const lessonId = page.frontmatter['lesson'];
          const lesson = curriculum.lessons.find((item) => item.id === lessonId);
          if (typeof lessonId === 'string' && !lesson) {
            throw new Error(`课文 ${page._relativePath} 的 lesson「${lessonId}」不在课程总表里`);
          }
          if (lesson?.status !== 'published') {
            page.frontmatter.search = false;
            return;
          }
          page.title = `${lesson.id} ${lesson.title}`;
          if (page.frontmatter.search !== false) {
            await addLessonCodeToSearch(page, {
              repoRoot: path.resolve(docDirectory, '../..'),
              docDirectory,
            });
          }
        }),
      );
    },
  };
}
