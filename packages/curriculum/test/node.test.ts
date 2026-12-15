import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CURRICULUM_PATH, CurriculumError, loadCurriculum } from '../src/node.ts';

const tempDir = mkdtempSync(join(tmpdir(), 'curriculum-test-'));
afterAll(() => rmSync(tempDir, { recursive: true, force: true }));

function writeTemp(name: string, content: string): string {
  const file = join(tempDir, name);
  writeFileSync(file, content);
  return file;
}

function catchError(run: () => unknown): CurriculumError {
  try {
    run();
  } catch (error) {
    if (error instanceof CurriculumError) return error;
    throw error;
  }
  throw new Error('期望抛出 CurriculumError');
}

describe('loadCurriculum', () => {
  it('默认读取仓库里的课程总表', () => {
    expect(CURRICULUM_PATH.endsWith(join('curriculum', 'curriculum.json'))).toBe(true);
    expect(loadCurriculum().lessons.length).toBeGreaterThan(0);
  });

  it('文件不存在时抛出 CurriculumError', () => {
    const error = catchError(() => loadCurriculum(join(tempDir, 'missing.json')));
    expect(error.issues[0]?.message).toContain('无法读取或解析');
  });

  it('JSON 语法错误时抛出 CurriculumError', () => {
    const error = catchError(() => loadCurriculum(writeTemp('broken.json', '{ "version": 1,')));
    expect(error.issues).toHaveLength(1);
    expect(error.issues[0]?.path).toBe('');
  });

  it('校验不通过时错误信息列出每个问题', () => {
    const data = JSON.parse(readFileSync(CURRICULUM_PATH, 'utf8')) as {
      lessons: { slug: string }[];
    };
    data.lessons[1]!.slug = data.lessons[0]!.slug;
    const file = writeTemp('duplicate.json', JSON.stringify(data));
    const error = catchError(() => loadCurriculum(file));
    expect(error.filePath).toBe(file);
    expect(error.message).toContain('lessons[1].slug');
  });
});
