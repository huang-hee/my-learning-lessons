import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildJsonSchema } from '../src/json-schema.ts';
import { loadCurriculum } from '../src/node.ts';

describe('仓库里的课程总表', () => {
  const curriculum = loadCurriculum();

  it('14 个阶段（含补课组）、201 节、5 个里程碑', () => {
    expect(curriculum.stages.map((stage) => stage.id)).toEqual([
      '0',
      'R',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
    ]);
    expect(curriculum.lessons).toHaveLength(201);
    expect(curriculum.milestones.map((milestone) => milestone.afterStage)).toEqual([
      '1',
      '4',
      '7',
      '9',
      '11',
    ]);
  });

  // 上线的课会越来越多，这里只守住不该退回的；已上线课程的目录和课文齐不齐由 check:content 检查
  it('三节样章保持已上线', () => {
    const published = curriculum.lessons.filter((lesson) => lesson.status === 'published');
    expect(published.map((lesson) => lesson.slug)).toEqual(
      expect.arrayContaining(['1-7-minimal-chat', '2-19-agent-core-node', '3-9-asyncio']),
    );
  });

  it('实战课都标为 project', () => {
    for (const lesson of curriculum.lessons) {
      expect(lesson.kind === 'project', lesson.id).toBe(lesson.title.startsWith('实战：'));
    }
  });
});

describe('JSON Schema 文件', () => {
  it('与 zod 定义一致，改了定义要运行 pnpm --filter @mll/curriculum generate:schema', () => {
    const file = new URL('../schema/curriculum.schema.json', import.meta.url);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(buildJsonSchema());
  });
});
