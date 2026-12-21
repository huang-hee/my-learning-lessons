import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Curriculum } from '@mll/curriculum';
import { describe, expect, it } from 'vitest';
import { curriculumPages, validateLessonPage } from '../plugins/curriculum-pages.ts';

const curriculum = JSON.parse(
  readFileSync(new URL('../../curriculum/curriculum.json', import.meta.url), 'utf8'),
) as Curriculum;

describe('validateLessonPage', () => {
  it('lesson 写对、目录对应时通过', () => {
    expect(() =>
      validateLessonPage({ lesson: '1.7' }, 'stage-1/1-7-minimal-chat/index.mdx', curriculum),
    ).not.toThrow();
  });

  it('不写 lesson 的页面不检查', () => {
    expect(() => validateLessonPage({}, 'guide/index.mdx', curriculum)).not.toThrow();
  });

  it('不加引号的 1.10 被 YAML 读成数字时报错，并提示加引号', () => {
    expect(() =>
      validateLessonPage({ lesson: 1.1 }, 'stage-1/1-10-tool-call-approval/index.mdx', curriculum),
    ).toThrow(/要写成带引号的字符串，如 lesson: '1\.10'/);
  });

  it('编号与所在目录不一致时报错', () => {
    expect(() =>
      validateLessonPage({ lesson: '1.1' }, 'stage-1/1-7-minimal-chat/index.mdx', curriculum),
    ).toThrow(/应放在 stage-1\/1-1-[a-z-]+\/ 目录/);
  });

  it('编号不在总表里时报错', () => {
    expect(() => validateLessonPage({ lesson: '9.99' }, 'stage-9/x/index.mdx', curriculum)).toThrow(
      /不在课程总表里/,
    );
  });
});

describe('curriculumPages', () => {
  it('已有正文的编写中课程不再生成重复路由', async () => {
    const docDirectory = path.resolve(import.meta.dirname, '../docs');
    const lessonWithBody = curriculum.lessons.find((lesson) => {
      const stage = curriculum.stages.find((item) => item.id === lesson.stage);
      return Boolean(
        stage && existsSync(path.join(docDirectory, stage.slug, lesson.slug, 'index.mdx')),
      );
    });
    expect(lessonWithBody).toBeDefined();
    if (!lessonWithBody) return;

    const writingCurriculum: Curriculum = {
      ...curriculum,
      lessons: curriculum.lessons.map((lesson) =>
        lesson.id === lessonWithBody.id ? { ...lesson, status: 'writing' as const } : lesson,
      ),
    };
    const plugin = curriculumPages({
      curriculum: writingCurriculum,
      pagesDir: path.resolve(import.meta.dirname, '../theme/pages'),
      docDirectory,
    });
    const pages = await plugin.addPages?.({}, false);
    const stage = curriculum.stages.find((item) => item.id === lessonWithBody.stage);
    const routePath = `/${stage?.slug ?? lessonWithBody.stage}/${lessonWithBody.slug}/`;

    expect(pages?.some((page) => page.routePath === routePath)).toBe(false);
  });
});
