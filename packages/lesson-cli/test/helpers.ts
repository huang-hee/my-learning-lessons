import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCurriculum } from '@mll/curriculum/node';
import type { CliContext, Output } from '../src/context.ts';
import type { LessonJson } from '../src/lesson-json.ts';

export const realRepoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const runnerPath = fileURLToPath(new URL('./fixtures/runner.mjs', import.meta.url));

export const LESSON_PATH = 'lessons/stage-1/1-7-minimal-chat';

export function baseLessonJson(): LessonJson {
  return {
    id: '1.7',
    title: '最小流式对话页',
    language: 'typescript',
    prerequisites: [],
    difficulty: 2,
    toolchain: ['node'],
    demo: {
      command: ['node', '-e', 'console.log(process.env.LESSON_TARGET)'],
      cwd: '{target}',
      port: null,
    },
    test: {
      command: ['node', '{tests}/runner.mjs', '{target}', '{report}'],
      reporter: 'junit',
      timeoutMs: 20_000,
    },
  };
}

/** 测试仓库里默认已上线的课；其余一律编写中，不随真实总表每批上线变化 */
export const FIXTURE_PUBLISHED: readonly string[] = ['1.7', '2.19', '3.9'];

/** 真实总表的编排和课名，上线状态由测试指定 */
export function fixtureCurriculum(
  published: readonly string[] | 'all' = FIXTURE_PUBLISHED,
): string {
  const data = JSON.parse(
    readFileSync(join(realRepoRoot, 'curriculum/curriculum.json'), 'utf8'),
  ) as {
    lessons: { id: string; status: string }[];
  };
  for (const lesson of data.lessons) {
    lesson.status = published === 'all' || published.includes(lesson.id) ? 'published' : 'writing';
  }
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * 在临时目录里搭一个最小仓库：真实总表的编排（上线状态见 FIXTURE_PUBLISHED）+ 一节假的 1.7。
 * 目录名故意带空格和中文，所有用例都顺带验证路径处理。
 */
export function makeRepo(
  edit?: (lesson: LessonJson) => void,
  published: readonly string[] | 'all' = FIXTURE_PUBLISHED,
): {
  root: string;
  cleanup: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), '课程 仓库-'));
  mkdirSync(join(root, 'curriculum'));
  writeFileSync(join(root, 'curriculum/curriculum.json'), fixtureCurriculum(published));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ engines: { node: '>=24.15' } }));

  const lessonDir = join(root, LESSON_PATH);
  mkdirSync(join(lessonDir, 'starter/src'), { recursive: true });
  mkdirSync(join(lessonDir, 'solution'), { recursive: true });
  mkdirSync(join(lessonDir, 'tests'), { recursive: true });
  mkdirSync(join(lessonDir, 'node_modules/some-package'), { recursive: true });
  mkdirSync(join(lessonDir, 'starter/node_modules'), { recursive: true });
  writeFileSync(join(lessonDir, 'starter/src/hook.ts'), 'export const value = 1;\n');
  writeFileSync(join(lessonDir, 'starter/mode.txt'), 'fail');
  writeFileSync(join(lessonDir, 'solution/mode.txt'), 'pass');
  writeFileSync(join(lessonDir, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
  cpSync(runnerPath, join(lessonDir, 'tests/runner.mjs'));

  const lesson = baseLessonJson();
  edit?.(lesson);
  writeFileSync(join(lessonDir, 'lesson.json'), JSON.stringify(lesson));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export interface CapturedOutput extends Output {
  lines: string[];
  text(): string;
}

export function captureOutput(): CapturedOutput {
  const lines: string[] = [];
  return {
    lines,
    log: (text = '') => lines.push(text),
    error: (text) => lines.push(text),
    paint: (_tone, text) => text,
    text: () => lines.join('\n'),
  };
}

export function makeContext(root: string, out: Output = captureOutput()): CliContext {
  return {
    repoRoot: root,
    curriculum: loadCurriculum(join(root, 'curriculum/curriculum.json')),
    out,
    env: process.env,
  };
}
