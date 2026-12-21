import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { contentChecks } from '../src/checks/index.ts';
import { OUTLINE_PATH } from '../src/checks/outline.ts';
import { CURRICULUM_FILE, runContentChecks, STRUCTURE_CHECK_NAME } from '../src/run.ts';
import type { ContentCheck } from '../src/types.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 复制总表和大纲到临时目录，按需改写后再检查，避免碰仓库里的文件。 */
function makeRepo(edit?: (curriculum: Record<string, unknown>) => void): string {
  const root = mkdtempSync(join(tmpdir(), 'check-content-'));
  tempRoots.push(root);
  mkdirSync(join(root, 'curriculum'));
  mkdirSync(join(root, 'docs'));
  cpSync(join(repoRoot, OUTLINE_PATH), join(root, OUTLINE_PATH));
  const curriculum = JSON.parse(readFileSync(join(repoRoot, CURRICULUM_FILE), 'utf8')) as Record<
    string,
    unknown
  >;
  edit?.(curriculum);
  writeFileSync(join(root, CURRICULUM_FILE), JSON.stringify(curriculum));
  return root;
}

describe('runContentChecks', () => {
  it('总表与大纲一致、没有已上线课程时全部通过，各项按顺序执行', async () => {
    // 只用临时样例：仓库里的真实内容由 pnpm check:content 负责，单测不随课文进度失败
    const root = makeRepo((curriculum) => {
      for (const lesson of curriculum.lessons as { status: string }[]) lesson.status = 'writing';
    });
    const results = await runContentChecks(root);
    expect(results.map((result) => result.name)).toEqual([
      STRUCTURE_CHECK_NAME,
      ...contentChecks.map((check) => check.name),
    ]);
    expect(results.flatMap((result) => result.issues)).toEqual([]);
  });

  it('总表结构不通过时，后续检查标为跳过', async () => {
    const root = makeRepo((curriculum) => {
      const lessons = curriculum.lessons as { slug: string }[];
      lessons[1]!.slug = lessons[0]!.slug;
    });
    const [structure, ...rest] = await runContentChecks(root);
    expect(structure?.issues).toContainEqual({
      location: `${CURRICULUM_FILE} lessons[1].slug`,
      message: '「0-1-course-guide」与 0.1 重复',
    });
    expect(rest.every((result) => result.skipped === true)).toBe(true);
  });

  it('总表文件不存在时报在文件上', async () => {
    const root = makeRepo();
    rmSync(join(root, CURRICULUM_FILE));
    const [structure] = await runContentChecks(root);
    expect(structure?.issues[0]?.location).toBe(CURRICULUM_FILE);
  });

  it('课名与大纲不一致时报出', async () => {
    const root = makeRepo((curriculum) => {
      (curriculum.lessons as { title: string }[])[0]!.title = '改过的课名';
    });
    const results = await runContentChecks(root);
    expect(results[0]?.issues).toEqual([]);
    expect(results[1]?.issues[0]?.location).toBe('lessons[0].title');
  });

  it('按传入的检查列表依次执行，并把总表交给每个检查', async () => {
    const seen: number[] = [];
    const check: ContentCheck = {
      name: '示例检查',
      run: ({ curriculum }) => {
        seen.push(curriculum.lessons.length);
        return Promise.resolve([{ location: 'x', message: 'y' }]);
      },
    };
    const results = await runContentChecks(repoRoot, [check]);
    expect(seen).toEqual([198]);
    expect(results[1]).toEqual({ name: '示例检查', issues: [{ location: 'x', message: 'y' }] });
  });
});
