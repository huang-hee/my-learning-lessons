import type { Curriculum, Lesson, LessonStatus, Stage } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { describe, expect, it } from 'vitest';
import {
  adjacentStages,
  chineseNumber,
  currentLessonId,
  homeActionNote,
  lessonStatus,
  milestoneLabel,
  milestoneReached,
  publishedLessonGroups,
  roadmapEntries,
  roadmapItems,
  siteProgressLabel,
  stageAction,
  stageHeading,
  stageMetaCompact,
  stageMetaText,
  stageProgressLabel,
  stageStatus,
  traceSegments,
} from '../theme/components/pages/page-logic.ts';
import { homeAction } from '../theme/lib/curriculum.ts';

const real = loadCurriculum();
const T = '2026-01-01T00:00:00.000Z';

function stage(id: string, optional = false): Stage {
  return {
    id,
    slug: optional ? 'remedial' : `stage-${id}`,
    title: `阶段名 ${id}`,
    goal: '目标',
    direction: '方向',
    optional,
  };
}

function lesson(id: string, status: LessonStatus): Lesson {
  const [stageId = ''] = id.split('.');
  return {
    id,
    stage: stageId,
    slug: `${id.replace('.', '-')}-x`,
    title: `课程 ${id}`,
    summary: '讲什么',
    deliverable: '产物',
    kind: 'lesson',
    status,
  };
}

/** 0 → R → 1 → 2；1 有两节上线一节编写中，2 全部上线，R 全部编写中 */
const sample: Curriculum = {
  version: 1,
  milestones: [
    { id: 'm1', title: '里程碑甲', afterStage: '1' },
    { id: 'm2', title: '里程碑乙', afterStage: '2' },
  ],
  stages: [stage('0'), stage('R', true), stage('1'), stage('2')],
  lessons: [
    lesson('0.1', 'writing'),
    lesson('R.1', 'writing'),
    lesson('1.1', 'published'),
    lesson('1.2', 'published'),
    lesson('1.3', 'writing'),
    lesson('2.1', 'published'),
    lesson('2.2', 'published'),
  ],
};

describe('lessonStatus / currentLessonId', () => {
  it('上次访问且未完成的已上线课程才是「当前」', () => {
    expect(currentLessonId(sample, {}, '1.2')).toBe('1.2');
    expect(currentLessonId(sample, { '1.2': T }, '1.2')).toBeUndefined();
    expect(currentLessonId(sample, {}, '1.3')).toBeUndefined();
    expect(currentLessonId(sample, {}, '9.9')).toBeUndefined();
    expect(currentLessonId(sample, {}, undefined)).toBeUndefined();
  });

  it('编写中优先于完成标记，完成优先于当前', () => {
    const [l11, , l13] = sample.lessons.slice(2);
    expect(lessonStatus(l13!, { '1.3': T }, undefined)).toBe('draft');
    expect(lessonStatus(l11!, { '1.1': T }, '1.1')).toBe('done');
    expect(lessonStatus(l11!, {}, '1.1')).toBe('current');
    expect(lessonStatus(l11!, {}, '1.2')).toBe('todo');
  });
});

describe('publishedLessonGroups', () => {
  it('只列含已上线课的阶段和已上线课，部分发布的阶段总节数仍计入编写中的课', () => {
    expect(
      publishedLessonGroups(sample).map(({ stage, lessons, total }) => [
        stage.id,
        lessons.map(({ id }) => id),
        total,
      ]),
    ).toEqual([
      ['1', ['1.1', '1.2'], 3],
      ['2', ['2.1', '2.2'], 2],
    ]);
  });
});

describe('stageStatus', () => {
  it('整阶段编写中为 draft，全部节数完成才算 done', () => {
    expect(stageStatus({ done: 0, total: 5, published: 0 }, true)).toBe('draft');
    expect(stageStatus({ done: 2, total: 3, published: 2 }, false)).toBe('todo');
    expect(stageStatus({ done: 2, total: 3, published: 2 }, true)).toBe('current');
    expect(stageStatus({ done: 2, total: 2, published: 2 }, true)).toBe('done');
  });
});

describe('milestoneReached', () => {
  it('紧随的阶段全部完成才达成；阶段里有编写中的课就达不成', () => {
    const [m1, m2] = sample.milestones;
    expect(milestoneReached(sample, m2!, { '2.1': T, '2.2': T })).toBe(true);
    expect(milestoneReached(sample, m2!, { '2.1': T })).toBe(false);
    expect(milestoneReached(sample, m1!, { '1.1': T, '1.2': T })).toBe(false);
  });

  it('真实总表里第三个里程碑叫「具备独立交付能力」，在第 7 阶段之后', () => {
    const m3 = real.milestones[2]!;
    expect(milestoneLabel(real, m3)).toBe('里程碑三');
    expect(m3.title).toBe('具备独立交付能力');
    expect(m3.afterStage).toBe('7');
  });
});

describe('traceSegments', () => {
  it('前一项完成、后一项完成或正在学时线段才算走过', () => {
    expect(traceSegments(['done', 'done', 'current', 'todo', 'draft'])).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(traceSegments(['done', 'todo'])).toEqual([false]);
    expect(traceSegments(['todo'])).toEqual([]);
    expect(traceSegments([])).toEqual([]);
  });
});

describe('文案', () => {
  it('全站进度：补课组计入总数', () => {
    expect(siteProgressLabel({ done: 0, published: 3, total: 177 })).toBe(
      '已完成 0 节，已上线 3 节，共 177 节',
    );
  });

  it('阶段节数说明覆盖编写中、部分上线、全部上线', () => {
    expect(stageMetaText({ done: 0, total: 5, published: 0 })).toBe('5 节，编写中');
    expect(stageMetaText({ done: 0, total: 14, published: 1 })).toBe('14 节，已上线 1 节');
    expect(stageMetaText({ done: 0, total: 14, published: 14 })).toBe('14 节，已全部上线');
    expect(stageMetaCompact({ done: 0, total: 14, published: 1 })).toBe('已上线 1 / 14');
    expect(stageMetaCompact({ done: 0, total: 8, published: 0 })).toBe('编写中');
  });

  it('阶段进度：分母为总节数；整阶段编写中写「编写中」', () => {
    expect(stageProgressLabel({ done: 6, total: 14, published: 11 }, true)).toBe(
      '已完成 6 / 14，已上线 11 节',
    );
    expect(stageProgressLabel({ done: 6, total: 14, published: 11 }, false)).toBe('已完成 6 / 14');
    expect(stageProgressLabel({ done: 0, total: 20, published: 0 }, true)).toBe(
      '已完成 0 / 20，编写中',
    );
    expect(stageProgressLabel({ done: 0, total: 20, published: 0 }, false)).toBe(
      '已完成 0 / 20，编写中',
    );
    expect(stageProgressLabel({ done: 14, total: 14, published: 14 }, true)).toBe(
      '已完成 14 / 14，已全部上线',
    );
  });

  it('中文序号', () => {
    expect([1, 2, 3, 4, 5, 10, 12].map(chineseNumber)).toEqual([
      '一',
      '二',
      '三',
      '四',
      '五',
      '十',
      '十二',
    ]);
  });

  it('阶段全称：补课组只用名称', () => {
    expect(stageHeading(stage('1'))).toBe('阶段 1 · 阶段名 1');
    expect(stageHeading(stage('R', true))).toBe('阶段名 R');
  });

  it('首页按钮说明写明进入哪一节', () => {
    const first = sample.lessons[2]!;
    expect(homeActionNote({ kind: 'start', lesson: first }, undefined)).toBe(
      '从第一节已上线的课开始：1.1 课程 1.1',
    );
    expect(homeActionNote({ kind: 'continue', lesson: first }, '1.1')).toBe(
      '上次学到：1.1 课程 1.1',
    );
    expect(homeActionNote({ kind: 'continue', lesson: first }, '2.1')).toBe(
      '接下来学：1.1 课程 1.1',
    );
    expect(homeActionNote({ kind: 'allDone' }, undefined)).toContain('新课程上线后');
    expect(homeActionNote({ kind: 'none' }, undefined)).toContain('编写中');
  });
});

describe('stageAction', () => {
  it('整阶段编写中没有按钮', () => {
    expect(stageAction(sample, '0', {}, undefined)).toEqual({ kind: 'none' });
  });

  it('没有进度时开始本阶段第一节已上线的课', () => {
    expect(stageAction(sample, '1', {}, undefined)).toMatchObject({
      kind: 'start',
      lesson: { id: '1.1' },
    });
  });

  it('上次访问的本阶段课程优先；否则接着第一节没完成的', () => {
    expect(stageAction(sample, '1', {}, '1.2')).toMatchObject({
      kind: 'continue',
      lesson: { id: '1.2' },
    });
    expect(stageAction(sample, '1', { '1.1': T }, '2.1')).toMatchObject({
      kind: 'continue',
      lesson: { id: '1.2' },
    });
  });

  it('本阶段已上线的课都完成', () => {
    expect(stageAction(sample, '1', { '1.1': T, '1.2': T }, undefined)).toEqual({
      kind: 'allDone',
    });
  });
});

describe('roadmapItems / roadmapEntries', () => {
  it('补课组为旁支，里程碑紧跟所在阶段', () => {
    expect(
      roadmapItems(sample).map((item) =>
        item.type === 'milestone' ? `M:${item.milestone.id}` : `${item.type}:${item.stage.id}`,
      ),
    ).toEqual(['stage:0', 'branch:R', 'stage:1', 'M:m1', 'stage:2', 'M:m2']);
  });

  it('真实总表：14 个阶段（含补课组）和 5 个里程碑都出现，补课组排在阶段 0 之后', () => {
    const items = roadmapItems(real);
    expect(items.filter((item) => item.type === 'stage')).toHaveLength(13);
    expect(items.filter((item) => item.type === 'branch')).toHaveLength(1);
    expect(items.filter((item) => item.type === 'milestone')).toHaveLength(5);
    expect(items[1]).toMatchObject({ type: 'branch', stage: { id: 'R' } });
  });

  it('没有进度时没有当前阶段，所有线段都没走过', () => {
    const entries = roadmapEntries(sample, {}, undefined);
    expect(entries.map((entry) => entry.status)).toEqual([
      'draft',
      'draft',
      'todo',
      'todo',
      'todo',
      'todo',
    ]);
    expect(entries.some((entry) => entry.lineTopDone || entry.lineBottomDone)).toBe(false);
  });

  it('继续学习的课所在阶段为当前；完成的阶段与其后里程碑之间的线走过', () => {
    const entries = roadmapEntries(sample, { '2.1': T, '2.2': T }, '1.2');
    const byKey = Object.fromEntries(
      entries.map((entry) => [
        entry.item.type === 'milestone' ? entry.item.milestone.id : entry.item.stage.id,
        entry,
      ]),
    );
    expect(byKey['1']?.status).toBe('current');
    expect(byKey['2']?.status).toBe('done');
    expect(byKey.m2?.status).toBe('done');
    expect(byKey['2']?.lineBottomDone).toBe(true);
    expect(byKey.m2?.lineTopDone).toBe(true);
    expect(byKey.m1?.status).toBe('todo');
    expect(byKey.m1?.lineBottomDone).toBe(false);
    // 阶段 0 编写中：通往旁支的主线没走过
    expect(byKey.R?.lineTopDone).toBe(false);
  });

  it('真实总表的当前阶段与首页按钮一致', () => {
    // 只用真实的阶段和课程编排；上线状态固定为全部已上线，不随每批上线变化
    const published: Curriculum = {
      ...real,
      lessons: real.lessons.map((lesson) => ({ ...lesson, status: 'published' })),
    };
    const action = homeAction(published, {}, '2.19');
    expect(action).toMatchObject({ kind: 'continue', lesson: { id: '2.19' } });
    const current = roadmapEntries(published, {}, '2.19').filter(
      (entry) => entry.status === 'current',
    );
    expect(current.map((entry) => entry.item.type !== 'milestone' && entry.item.stage.id)).toEqual([
      '2',
    ]);
  });
});

describe('adjacentStages', () => {
  it('主线阶段之间跳过补课组', () => {
    expect(adjacentStages(sample, '1')).toMatchObject({ prev: { id: '0' }, next: { id: '2' } });
    expect(adjacentStages(sample, '0').prev).toBeUndefined();
    expect(adjacentStages(sample, '2').next).toBeUndefined();
  });

  it('补课组前后接它在总表里的邻居', () => {
    expect(adjacentStages(sample, 'R')).toMatchObject({ prev: { id: '0' }, next: { id: '1' } });
  });

  it('不存在的阶段', () => {
    expect(adjacentStages(sample, '99')).toEqual({});
  });
});
