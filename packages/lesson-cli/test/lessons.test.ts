import { join } from 'node:path';
import { loadCurriculum } from '@mll/curriculum/node';
import { describe, expect, it } from 'vitest';
import { validateLessonJson } from '../src/lesson-json.ts';
import {
  findLesson,
  normalizeLessonInput,
  resolveLessonPaths,
  similarLessons,
} from '../src/lessons.ts';
import { fillPlaceholders } from '../src/placeholders.ts';
import { baseLessonJson } from './helpers.ts';

const curriculum = loadCurriculum();

describe('编号', () => {
  it('规范化各种写法', () => {
    expect(normalizeLessonInput('1-7')).toBe('1.7');
    expect(normalizeLessonInput('r_1')).toBe('R.1');
    expect(normalizeLessonInput(' 3.09 ')).toBe('3.9');
  });

  it('按编号或目录名找到课程', () => {
    expect(findLesson(curriculum, '3-9')?.slug).toBe('3-9-asyncio');
    expect(findLesson(curriculum, '2-19-agent-core-node')?.id).toBe('2.19');
    expect(findLesson(curriculum, '99.1')).toBeUndefined();
  });

  it('相近编号把编辑距离最小的排在前面', () => {
    expect(similarLessons(curriculum, '1.77')[0]?.id).toBe('1.7');
    expect(similarLessons(curriculum, '2.199').map((lesson) => lesson.id)).toContain('2.19');
  });
});

describe('paths', () => {
  const root = '/repo';
  const lessonDir = '/repo/lessons/stage-2/2-19-agent-core-node';

  it('没写 paths 时指向课程目录下的同名目录', () => {
    expect(resolveLessonPaths(root, lessonDir, {})).toEqual({
      starterDir: join(lessonDir, 'starter'),
      solutionDir: join(lessonDir, 'solution'),
      testsDir: join(lessonDir, 'tests'),
    });
  });

  it('paths 相对仓库根，可以只写其中几项（2.19 的写法）', () => {
    expect(
      resolveLessonPaths(root, lessonDir, {
        paths: {
          solution: 'projects/agent-core/node',
          tests: 'projects/agent-core/contract-tests',
        },
      }),
    ).toEqual({
      starterDir: join(lessonDir, 'starter'),
      solutionDir: join(root, 'projects/agent-core/node'),
      testsDir: join(root, 'projects/agent-core/contract-tests'),
    });
  });
});

describe('lesson.json 校验', () => {
  it('合法的 lesson.json 通过', () => {
    expect(validateLessonJson(baseLessonJson()).ok).toBe(true);
  });

  it('不认识的占位符、判题没写 {report}、用了 {port} 却没写端口都报出', () => {
    const lesson = baseLessonJson();
    lesson.demo = { command: ['vite', '--port', '{port}', '{report}'] };
    lesson.test.command = ['vitest', '{target}', '{lessons}'];
    const result = validateLessonJson(lesson);
    expect(result.ok).toBe(false);
    const messages = result.ok
      ? []
      : result.issues.map((issue) => `${issue.path} ${issue.message}`);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringContaining('demo.command.3 不认识的占位符「{report}」'),
        expect.stringContaining('test.command.2 不认识的占位符「{lessons}」'),
        expect.stringContaining('demo.port 示例命令用了 {port}'),
        expect.stringContaining('test.command reporter 为 junit'),
      ]),
    );
  });

  it('services 只能是 postgres、redis，不能重复', () => {
    expect(validateLessonJson({ ...baseLessonJson(), services: ['postgres', 'redis'] }).ok).toBe(
      true,
    );
    const issues = (services: string[]) => {
      const result = validateLessonJson({ ...baseLessonJson(), services });
      return result.ok ? [] : result.issues.map((issue) => `${issue.path} ${issue.message}`);
    };
    expect(issues(['postgres', 'mysql'])).toEqual([expect.stringContaining('services.1')]);
    expect(issues(['redis', 'redis'])).toEqual(['services.1 「redis」重复了']);
  });

  it('smoke 写 "demo" 时沿用示例的设置，监听端口的示例不能写', () => {
    const issues = (smoke: unknown, port: number | null = null) => {
      const base = baseLessonJson();
      const result = validateLessonJson({ ...base, demo: { ...base.demo, port }, smoke });
      return result.ok ? [] : result.issues.map((issue) => `${issue.path} ${issue.message}`);
    };
    expect(
      issues([{ command: 'demo', output: ['完成'] }, { command: ['node', '{lesson}/a.mjs'] }]),
    ).toEqual([]);
    expect(issues([{ command: 'demo' }], 4000)).toEqual([expect.stringContaining('不会自己结束')]);
    expect(issues([{ command: 'demo', needsMockLlm: true }])).toEqual([
      expect.stringContaining('不用再写'),
    ]);
    expect(issues([{ command: ['node', '{report}'] }])).toEqual([
      expect.stringContaining('smoke.0.command.1 不认识的占位符「{report}」'),
    ]);
  });

  it('paths 不能是绝对路径或跑到仓库外', () => {
    const lesson = { ...baseLessonJson(), paths: { solution: '/etc', tests: '../outside' } };
    const result = validateLessonJson(lesson);
    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual([
      'paths.solution',
      'paths.tests',
    ]);
  });
});

describe('占位符', () => {
  it('替换整段或嵌在参数中间的占位符，路径里的空格和中文原样保留', () => {
    expect(
      fillPlaceholders(['--outputFile={report}', '{target}', '{port}'], {
        lesson: '/a',
        target: '/课程 目录/workspace/1.7',
        tests: '/a/tests',
        report: '/tmp/r.xml',
        port: 5173,
      }),
    ).toEqual(['--outputFile=/tmp/r.xml', '/课程 目录/workspace/1.7', '5173']);
  });
});
