import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Curriculum } from '@mll/curriculum';
import { loadCurriculum } from '@mll/curriculum/node';
import { afterEach, describe, expect, it } from 'vitest';
import { checkLessons } from '../src/check.ts';
import { webkitLessons } from '../src/webkit-lessons.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../src/webkit-lessons.ts', import.meta.url));

const LOCK_WITH_WEBKIT = '[[package]]\nname = "webkit2gtk-sys"\nversion = "2.0.2"\n';
/** 名字只是相近，不算 */
const LOCK_WITHOUT_WEBKIT = '[[package]]\nname = "webkit2gtk-sys-helper"\nversion = "1.0.0"\n';

/** 第 n 节课的状态；没写的都已上线 */
function sampleCurriculum(count: number, planned: readonly number[] = []): Curriculum {
  return {
    lessons: Array.from({ length: count }, (_, index) => ({
      id: `1.${index + 1}`,
      stage: '1',
      slug: `1-${index + 1}-sample`,
      title: `第 ${index + 1} 节`,
      status: planned.includes(index + 1) ? 'planned' : 'published',
    })),
  } as unknown as Curriculum;
}

describe('webkitLessons', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** 临时仓库：files 的键是课目录下的路径，如 1-2-sample/solution/Cargo.lock */
  function sampleRepo(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'webkit-lessons-'));
    roots.push(root);
    for (const [path, content] of Object.entries(files)) {
      const file = join(root, 'lessons', 'stage-1', path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    return root;
  }

  it('只列出这一片里 Cargo.lock 写着 webkit2gtk-sys 的课，放在哪一层都算', () => {
    const root = sampleRepo({
      '1-1-sample/solution/Cargo.lock': LOCK_WITH_WEBKIT,
      '1-2-sample/solution/Cargo.lock': LOCK_WITHOUT_WEBKIT,
      '1-3-sample/examples/steps/step1/Cargo.lock': LOCK_WITH_WEBKIT,
      '1-4-sample/examples/lab/Cargo.lock': LOCK_WITH_WEBKIT,
    });
    const curriculum = sampleCurriculum(6);
    expect(webkitLessons(root, curriculum, { index: 1, total: 2 })).toEqual(['1.1', '1.3']);
    expect(webkitLessons(root, curriculum, { index: 2, total: 2 })).toEqual(['1.4']);
    expect(webkitLessons(root, curriculum, { index: 2, total: 6 })).toEqual([]);
  });

  it('不看构建产物和依赖目录里的 Cargo.lock', () => {
    const root = sampleRepo({
      '1-1-sample/solution/target/package/demo/Cargo.lock': LOCK_WITH_WEBKIT,
      '1-1-sample/starter/node_modules/demo/Cargo.lock': LOCK_WITH_WEBKIT,
    });
    expect(webkitLessons(root, sampleCurriculum(1), { index: 1, total: 1 })).toEqual([]);
  });

  it('每一片的课和 check:lessons 判的是同一批：没上线的课不占位置', async () => {
    const count = 9;
    const root = sampleRepo(
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `1-${index + 1}-sample/Cargo.lock`,
          LOCK_WITH_WEBKIT,
        ]),
      ),
    );
    const curriculum = sampleCurriculum(count, [2, 5]);
    for (const total of [1, 2, 4]) {
      for (let index = 1; index <= total; index += 1) {
        // 课目录里没有 lesson.json，每节课只报一条问题，不会真的判题
        const reports = await checkLessons(root, curriculum, () => Promise.reject(new Error()), {
          shard: { index, total },
        });
        expect(webkitLessons(root, curriculum, { index, total })).toEqual(
          reports.map((report) => report.lesson.id),
        );
      }
    }
  });

  it('仓库里的 Tauri 课都认得出来，基本档和强度档的片合起来都不漏', () => {
    const curriculum = loadCurriculum();
    const all = webkitLessons(REPO_ROOT, curriculum, { index: 1, total: 1 });
    expect(all).toEqual(expect.arrayContaining(['8.18', '8.19', '8.20']));
    for (const total of [6, 12]) {
      const shards = Array.from({ length: total }, (_, index) =>
        webkitLessons(REPO_ROOT, curriculum, { index: index + 1, total }),
      );
      expect(shards.flat().sort()).toEqual([...all].sort());
    }
  });
});

describe('命令行', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

  it('打印编号，以 0 退出', () => {
    const result = run('--shard', '1/1');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('、')).toContain('8.18');
  });

  it('没给片号、片号写错时以 2 退出，不会被当成「这一片不用装」', () => {
    for (const args of [[], ['--shard', ''], ['--shard', '/12'], ['--shard', '13/12']]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('--shard 应写成');
    }
  });
});
