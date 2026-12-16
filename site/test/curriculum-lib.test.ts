import type { Curriculum, Lesson, LessonStatus, Stage } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { describe, expect, it } from 'vitest';
import {
  adjacentLessons,
  findLessonByPath,
  homeAction,
  lessonPath,
  siteProgress,
  stageLessons,
  stagePath,
  stageProgress,
} from '../theme/lib/curriculum.ts';

const real = loadCurriculum();

function stage(id: string, slug: string): Stage {
  return { id, slug, title: `阶段 ${id}`, goal: '目标', direction: '方向', optional: id === 'R' };
}

function lesson(id: string, slug: string, status: LessonStatus): Lesson {
  const [stageId = ''] = id.split('.');
  return {
    id,
    stage: stageId,
    slug,
    title: `课程 ${id}`,
    summary: '讲什么',
    deliverable: '产物',
    kind: 'lesson',
    status,
  };
}

// 测试自己构造的小总表，不依赖仓库里哪些课已上线：首节是编写中，补课组夹在两个阶段之间，
// 已上线和编写中混排（R.2、1.1、1.3 编写中），末节已上线
const small: Curriculum = {
  version: 1,
  milestones: [],
  stages: [
    stage('0', 'stage-0'),
    stage('R', 'remedial'),
    stage('1', 'stage-1'),
    stage('2', 'stage-2'),
  ],
  lessons: [
    lesson('0.1', '0-1-intro', 'writing'),
    lesson('0.2', '0-2-check', 'published'),
    lesson('R.1', 'r-1-types', 'published'),
    lesson('R.2', 'r-2-hooks', 'writing'),
    lesson('1.1', '1-1-stream', 'writing'),
    lesson('1.2', '1-2-chat', 'published'),
    lesson('1.3', '1-3-resume', 'writing'),
    lesson('2.1', '2-1-server', 'published'),
  ],
};

const byId = (curriculum: Curriculum, id: string): Lesson => {
  const found = curriculum.lessons.find((item) => item.id === id);
  if (!found) throw new Error(`测试数据里没有 ${id}`);
  return found;
};

const done = (...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, '2026-12-01T00:00:00Z']));

describe('路径', () => {
  it('lessonPath 与 stagePath 不带 base，以斜杠结尾', () => {
    expect(lessonPath(byId(real, '1.7'), real.stages)).toBe('/stage-1/1-7-minimal-chat/');
    expect(lessonPath(byId(small, 'R.1'), small.stages)).toBe('/remedial/r-1-types/');
    expect(stagePath(small.stages[1] as Stage)).toBe('/stages/remedial/');
  });

  it('lessonPath 遇到不存在的阶段时报错', () => {
    expect(() => lessonPath(lesson('9.1', '9-1-x', 'writing'), small.stages)).toThrow(/阶段 9/);
  });

  it.each([
    '/stage-1/1-7-minimal-chat/',
    '/stage-1/1-7-minimal-chat',
    'stage-1/1-7-minimal-chat',
    '/stage-1/1-7-minimal-chat.html',
    '/stage-1/1-7-minimal-chat/index.html',
    '/stage-1/1-7-minimal-chat/?from=home#setup',
  ])('findLessonByPath 识别 %s', (routePath) => {
    expect(findLessonByPath(real, routePath)?.id).toBe('1.7');
  });

  it.each([
    '/',
    '/stages/stage-1/',
    '/stage-2/1-7-minimal-chat/',
    '/stage-1/no-such-lesson/',
    '/stage-1/1-7-minimal-chat/extra/',
    '/roadmap.html',
  ])('findLessonByPath 对 %s 返回 undefined', (routePath) => {
    expect(findLessonByPath(real, routePath)).toBeUndefined();
  });

  it('findLessonByPath 也能找到编写中的课', () => {
    expect(findLessonByPath(small, '/stage-1/1-1-stream/')?.status).toBe('writing');
  });
});

describe('adjacentLessons', () => {
  it('首节没有上一节', () => {
    expect(adjacentLessons(small, '0.1')).toEqual({ prev: undefined, next: byId(small, '0.2') });
    expect(adjacentLessons(real, real.lessons[0]?.id ?? '').prev).toBeUndefined();
  });

  it('末节没有下一节', () => {
    expect(adjacentLessons(small, '2.1')).toEqual({ prev: byId(small, '1.3'), next: undefined });
    expect(adjacentLessons(real, real.lessons.at(-1)?.id ?? '').next).toBeUndefined();
  });

  it('相邻是编写中的课也照样返回，跨阶段按总表顺序', () => {
    const { prev, next } = adjacentLessons(small, '1.2');
    expect(prev?.id).toBe('1.1');
    expect(prev?.status).toBe('writing');
    expect(next?.id).toBe('1.3');
    expect(next?.status).toBe('writing');
    expect(adjacentLessons(small, '0.2').next?.id).toBe('R.1');
    expect(adjacentLessons(small, 'R.2').next?.id).toBe('1.1');
    expect(adjacentLessons(small, '1.3').next?.id).toBe('2.1');
  });

  it('未知编号返回空对象', () => {
    expect(adjacentLessons(small, '9.9')).toEqual({});
  });
});

describe('进度统计', () => {
  it('stageLessons 按总表顺序列出', () => {
    expect(stageLessons(small, '1').map((item) => item.id)).toEqual(['1.1', '1.2', '1.3']);
    expect(stageLessons(small, '9')).toEqual([]);
  });

  it('stageProgress 分母含编写中的课，编写中与未知编号不计入完成', () => {
    expect(stageProgress(small, '1', {})).toEqual({ done: 0, total: 3, published: 1 });
    expect(stageProgress(small, '1', done('1.1', '1.2', '1.3', '9.9'))).toEqual({
      done: 1,
      total: 3,
      published: 1,
    });
    // 别的阶段完成的课不计入本阶段
    expect(stageProgress(small, '1', done('2.1', 'R.1'))).toEqual({
      done: 0,
      total: 3,
      published: 1,
    });
  });

  it('siteProgress：0 节完成', () => {
    expect(siteProgress(small, {})).toEqual({ done: 0, published: 4, total: 8 });
  });

  it('siteProgress：全部完成，编写中和未知编号不计入', () => {
    const all = done(...small.lessons.map((item) => item.id), 'X.1', '99.1');
    expect(siteProgress(small, all)).toEqual({ done: 4, published: 4, total: 8 });
  });

  it('siteProgress 计入补课组', () => {
    expect(siteProgress(small, done('R.1'))).toEqual({ done: 1, published: 4, total: 8 });
  });
});

describe('homeAction', () => {
  it('没有进度时开始学习第一节已上线的课（跳过编写中的首节）', () => {
    expect(homeAction(small, {}, undefined)).toEqual({ kind: 'start', lesson: byId(small, '0.2') });
    // 首个阶段整段都在编写中时，跨阶段找到第一节已上线的课
    const laterStart: Curriculum = {
      ...small,
      lessons: small.lessons.map((item) =>
        ['0.2', 'R.1'].includes(item.id) ? { ...item, status: 'writing' } : item,
      ),
    };
    expect(homeAction(laterStart, {}, undefined)).toEqual({
      kind: 'start',
      lesson: byId(laterStart, '1.2'),
    });
  });

  it('只有未知编号或指向编写中课程的 lastVisited 不算有进度', () => {
    expect(homeAction(small, done('9.9'), '0.1')).toMatchObject({ kind: 'start' });
    expect(homeAction(small, {}, 'nope')).toMatchObject({ kind: 'start' });
  });

  it('优先继续 lastVisited 指向的未完成课', () => {
    expect(homeAction(small, done('0.2'), '1.2')).toEqual({
      kind: 'continue',
      lesson: byId(small, '1.2'),
    });
  });

  it('只有 lastVisited 也算有进度', () => {
    expect(homeAction(small, {}, 'R.1')).toEqual({ kind: 'continue', lesson: byId(small, 'R.1') });
  });

  it('lastVisited 已完成或是编写中时，取按顺序第一节未完成的已上线课', () => {
    expect(homeAction(small, done('0.2'), '0.2')).toEqual({
      kind: 'continue',
      lesson: byId(small, 'R.1'),
    });
    expect(homeAction(small, done('0.2', 'R.1'), '1.1')).toEqual({
      kind: 'continue',
      lesson: byId(small, '1.2'),
    });
    // 跨阶段并跳过编写中的课
    expect(homeAction(small, done('0.2', 'R.1', '1.2'), undefined)).toEqual({
      kind: 'continue',
      lesson: byId(small, '2.1'),
    });
  });

  it('编写中的课标记完成也算有进度', () => {
    expect(homeAction(small, done('1.1'), undefined)).toEqual({
      kind: 'continue',
      lesson: byId(small, '0.2'),
    });
  });

  it('全部已上线课程完成', () => {
    expect(homeAction(small, done('0.2', 'R.1', '1.2', '2.1'), '1.2')).toEqual({ kind: 'allDone' });
    // 编写中的课没完成也算全部完成
    expect(homeAction(small, done('0.2', 'R.1', '1.2', '2.1'), undefined)).toEqual({
      kind: 'allDone',
    });
  });

  it('没有任何已上线课程', () => {
    const empty: Curriculum = {
      ...small,
      lessons: small.lessons.map((item) => ({ ...item, status: 'writing' })),
    };
    expect(homeAction(empty, {}, undefined)).toEqual({ kind: 'none' });
  });
});
