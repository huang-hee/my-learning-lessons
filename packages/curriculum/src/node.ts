import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Curriculum } from './schema.ts';
import { validateCurriculum, type CurriculumIssue } from './validate.ts';

/** 仓库里课程总表的绝对路径。 */
export const CURRICULUM_PATH = fileURLToPath(
  new URL('../../../curriculum/curriculum.json', import.meta.url),
);

export class CurriculumError extends Error {
  readonly filePath: string;
  readonly issues: readonly CurriculumIssue[];

  constructor(filePath: string, issues: readonly CurriculumIssue[]) {
    const lines = issues.map((issue) => `  - ${issue.path || '(文件)'}：${issue.message}`);
    super([`课程总表校验失败：${filePath}`, ...lines].join('\n'));
    this.name = 'CurriculumError';
    this.filePath = filePath;
    this.issues = issues;
  }
}

/**
 * 读取并校验课程总表，不通过时抛出 CurriculumError。
 * 用同步读取：调用方多是构建配置和命令行启动阶段，同步更容易接入。
 */
export function loadCurriculum(filePath: string = CURRICULUM_PATH): Curriculum {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CurriculumError(filePath, [{ path: '', message: `无法读取或解析：${reason}` }]);
  }

  const result = validateCurriculum(data);
  if (!result.ok) throw new CurriculumError(filePath, result.issues);
  return result.curriculum;
}
