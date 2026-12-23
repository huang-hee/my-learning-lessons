import { join } from 'node:path';
import { CurriculumError, loadCurriculum } from '@mll/curriculum/node';
import { contentChecks } from './checks/index.ts';
import type { Curriculum } from '@mll/curriculum';
import type { CheckResult, ContentCheck } from './types.ts';

export const CURRICULUM_FILE = 'curriculum/curriculum.json';
export const STRUCTURE_CHECK_NAME = '课程总表结构、编号连续、slug 唯一';

/**
 * 先校验课程总表结构；不通过就停下，因为后续检查都依赖一份正确的总表。
 */
export async function runContentChecks(
  repoRoot: string,
  checks: readonly ContentCheck[] = contentChecks,
): Promise<CheckResult[]> {
  const curriculumPath = join(repoRoot, CURRICULUM_FILE);
  let curriculum: Curriculum;
  try {
    curriculum = loadCurriculum(curriculumPath);
  } catch (error) {
    if (!(error instanceof CurriculumError)) throw error;
    const issues = error.issues.map((issue) => ({
      location: issue.path ? `${CURRICULUM_FILE} ${issue.path}` : CURRICULUM_FILE,
      message: issue.message,
    }));
    return [
      { name: STRUCTURE_CHECK_NAME, issues },
      ...checks.map((check) => ({ name: check.name, issues: [], skipped: true })),
    ];
  }

  const results: CheckResult[] = [{ name: STRUCTURE_CHECK_NAME, issues: [] }];
  for (const check of checks) {
    const outcome = await check.run({ repoRoot, curriculum });
    if (Array.isArray(outcome)) results.push({ name: check.name, issues: outcome });
    else if ('issues' in outcome) results.push({ name: check.name, ...outcome });
    else results.push({ name: check.name, issues: [], nothingToCheck: outcome.nothingToCheck });
  }
  return results;
}
