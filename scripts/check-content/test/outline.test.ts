import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Curriculum } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { describe, expect, it } from 'vitest';
import { compareWithOutline, OUTLINE_PATH, parseOutlineLessons } from '../src/checks/outline.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function smallCurriculum(): Curriculum {
  const lesson = (id: string, title: string) => ({
    id,
    stage: id.slice(0, id.indexOf('.')),
    slug: `${id.replace('.', '-').toLowerCase()}-x`,
    title,
    summary: '讲什么',
    deliverable: '产物',
    kind: 'lesson' as const,
    status: 'writing' as const,
  });
  return {
    version: 1,
    milestones: [],
    stages: [
      { id: '0', slug: 'stage-0', title: '起步', goal: '目标', direction: 'A', optional: false },
    ],
    lessons: [lesson('0.1', '第一课'), lesson('0.2', '第二课'), lesson('0.3', '第三课')],
  };
}

const outline = [
  { id: '0.1', title: '第一课' },
  { id: '0.2', title: '第二课' },
  { id: '0.3', title: '第三课' },
];

describe('parseOutlineLessons', () => {
  it('从真实大纲中取出 188 节，保持文中顺序', () => {
    const lessons = parseOutlineLessons(readFileSync(`${repoRoot}/${OUTLINE_PATH}`, 'utf8'));
    expect(lessons).toHaveLength(188);
    expect(lessons[0]).toEqual({ id: '0.1', title: '这套课程怎么用' });
    expect(lessons[5]).toEqual({ id: 'R.1', title: '类型收窄与泛型' });
    expect(lessons.at(-1)).toEqual({ id: '12.11', title: 'Web 工作台与运行时间线' });
  });

  it('只读「课程清单」一节，跳过表头和分隔行', () => {
    const markdown = [
      '## 总览',
      '| 1.1 | 不该读到 |',
      '## 课程清单',
      '### 阶段 1',
      '| 编号 | 课程 | 讲什么 |',
      '| --- | --- | --- |',
      '| 1.1 | 事件循环 | 宏任务 |',
      '| 1.2 |  取消  | 超时 |',
      '## 附录',
      '| 1.3 | 也不该读到 |',
    ].join('\n');
    expect(parseOutlineLessons(markdown)).toEqual([
      { id: '1.1', title: '事件循环' },
      { id: '1.2', title: '取消' },
    ]);
  });

  it('没有「课程清单」时返回空数组', () => {
    expect(parseOutlineLessons('# 标题\n| 1.1 | 课 |')).toEqual([]);
  });
});

describe('compareWithOutline', () => {
  it('仓库里的总表与大纲一致', () => {
    const markdown = readFileSync(`${repoRoot}/${OUTLINE_PATH}`, 'utf8');
    expect(compareWithOutline(loadCurriculum(), parseOutlineLessons(markdown))).toEqual([]);
  });

  it('一致时没有问题', () => {
    expect(compareWithOutline(smallCurriculum(), outline)).toEqual([]);
  });

  it('课名不一致', () => {
    const curriculum = smallCurriculum();
    curriculum.lessons[1]!.title = '第 2 课';
    expect(compareWithOutline(curriculum, outline)).toEqual([
      {
        location: 'lessons[1].title',
        message: '「0.2」课名与大纲不一致：总表为「第 2 课」，大纲为「第二课」',
      },
    ]);
  });

  it('总表缺课、多课时各报一次，不再报顺序', () => {
    const curriculum = smallCurriculum();
    curriculum.lessons[2]!.id = '0.4';
    expect(compareWithOutline(curriculum, outline)).toEqual([
      { location: OUTLINE_PATH, message: '大纲里的「0.3」不在总表中' },
      { location: 'lessons[2]', message: '「0.4」不在课程大纲中' },
    ]);
  });

  it('编号集合相同但顺序不同', () => {
    const reordered = [outline[0]!, outline[2]!, outline[1]!];
    expect(compareWithOutline(smallCurriculum(), reordered)).toEqual([
      {
        location: 'lessons[1]',
        message: '顺序与大纲不一致：这里在大纲中是「0.3」，总表中是「0.2」',
      },
    ]);
  });
});
