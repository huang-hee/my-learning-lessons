import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Curriculum } from '@mll/curriculum';
import { readLessonJson } from '@mll/lesson-cli/lesson-json';
import { afterEach, describe, expect, it } from 'vitest';
import { createLesson, NewLessonError, TEMPLATES } from '../src/create.ts';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'new-lesson-'));
  roots.push(root);
  return root;
}

/** 固定的样例总表，不随仓库里的总表变化 */
const curriculum: Curriculum = {
  version: 1,
  milestones: [],
  stages: [
    { id: '1', slug: 'stage-1', title: '阶段一', goal: '目标', direction: 'A', optional: false },
    { id: 'R', slug: 'remedial', title: '补课', goal: '目标', direction: 'A', optional: true },
  ],
  lessons: [
    {
      id: '1.9',
      stage: '1',
      slug: '1-9-run-state-machine',
      title: '用状态机管理一次任务',
      summary: '讲什么',
      deliverable: '产物',
      kind: 'lesson',
      status: 'writing',
    },
    {
      id: 'R.1',
      stage: 'R',
      slug: 'r-1-narrowing-generics',
      title: '类型收窄与泛型',
      summary: '讲什么',
      deliverable: '产物',
      kind: 'lesson',
      status: 'writing',
    },
  ],
};

describe('createLesson', () => {
  it.each(TEMPLATES)(
    '%s 模板：按总表的编号、标题、目录名生成，lesson.json 合法',
    async (template) => {
      const root = tempRoot();
      const created = await createLesson({
        repoRoot: root,
        curriculum,
        id: '1.9',
        template,
        lockPython: false,
      });
      expect(created.dir).toBe('lessons/stage-1/1-9-run-state-machine');
      const dir = join(root, created.dir);
      const meta = readLessonJson(join(dir, 'lesson.json'));
      expect(meta.ok ? meta.lesson : meta.issues).toMatchObject({
        id: '1.9',
        title: '用状态机管理一次任务',
      });
      for (const sub of ['starter', 'solution', 'tests'])
        expect(existsSync(join(dir, sub))).toBe(true);
      // 占位符全部替换掉了
      for (const file of created.files) {
        expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(/\{\{\w+\}\}/);
      }
      // 错误实现的样例能直接用：要替换的原文在参考答案里恰好出现一次
      const { cases } = JSON.parse(readFileSync(join(dir, 'wrong/cases.json'), 'utf8')) as {
        cases: { edits: { file: string; find: string }[] }[];
      };
      expect(cases).toHaveLength(2);
      for (const { file, find } of cases.flatMap((item) => item.edits)) {
        const source = readFileSync(join(dir, 'solution', file), 'utf8');
        expect(source.split(find), `${file}：${find}`).toHaveLength(2);
      }
    },
  );

  it('rust 模板：生成独立 Cargo 包，示例与外部判题使用约定的命令', async () => {
    const root = tempRoot();
    const created = await createLesson({ repoRoot: root, curriculum, id: '1.9', template: 'rust' });
    const dir = join(root, created.dir);
    const meta = readLessonJson(join(dir, 'lesson.json'));
    expect(meta.ok ? meta.lesson : meta.issues).toMatchObject({
      language: 'rust',
      toolchain: ['rust', 'node'],
      demo: { command: ['cargo', 'run', '--locked', '--quiet'], cwd: '{target}' },
      test: {
        command: [
          'node',
          '{lesson}/../../../packages/lesson-cli/src/cargo.ts',
          '{target}',
          '{tests}',
          '{report}',
        ],
        reporter: 'cargo',
      },
    });

    for (const target of ['starter', 'solution']) {
      const manifest = readFileSync(join(dir, target, 'Cargo.toml'), 'utf8');
      const lock = readFileSync(join(dir, target, 'Cargo.lock'), 'utf8');
      expect(manifest).toContain('edition = "2024"');
      expect(manifest).toContain('name = "lesson-1-9-run-state-machine"');
      expect(lock).toContain('name = "lesson-1-9-run-state-machine"');
      expect(existsSync(join(dir, target, 'src/lib.rs'))).toBe(true);
      expect(existsSync(join(dir, target, 'src/main.rs'))).toBe(true);
      expect(existsSync(join(dir, target, 'tests'))).toBe(false);
    }
    const cases = JSON.parse(readFileSync(join(dir, 'tests/cases.json'), 'utf8')) as Record<
      string,
      string
    >;
    const grade = readFileSync(join(dir, 'tests/grade.rs'), 'utf8');
    expect(grade).toContain('use lesson_1_9_run_state_machine::greet;');
    expect(Object.keys(cases)).toEqual(
      [...grade.matchAll(/^#\[test\]\r?\nfn (\w+)\(/gm)].map((match) => match[1]),
    );
  });

  it('java 模板：生成 Java 21 Maven 项目和 JUnit 判题骨架', async () => {
    const root = tempRoot();
    const created = await createLesson({ repoRoot: root, curriculum, id: '1.9', template: 'java' });
    const dir = join(root, created.dir);
    const meta = readLessonJson(join(dir, 'lesson.json'));
    expect(meta.ok ? meta.lesson : meta.issues).toMatchObject({
      language: 'java',
      toolchain: ['java', 'maven'],
      test: {
        reporter: 'java',
        command: [
          'node',
          '{lesson}/../../../packages/lesson-cli/src/java.ts',
          '{target}',
          '{tests}',
          '{report}',
        ],
      },
    });
    for (const part of ['starter', 'solution']) {
      const pom = readFileSync(join(dir, part, 'pom.xml'), 'utf8');
      expect(pom).toContain('<maven.compiler.release>21</maven.compiler.release>');
      expect(pom).toContain('junit-jupiter');
      expect(pom).toContain(`<artifactId>lesson-1-9-run-state-machine-${part}</artifactId>`);
      expect(pom).toContain('maven-surefire-plugin');
    }
    // 判题用练习自己的 pom.xml，用例都写了要求
    expect(existsSync(join(dir, 'tests/pom.xml'))).toBe(false);
    const grade = readFileSync(
      join(dir, 'tests/src/test/java/com/mll/lesson/GradeTest.java'),
      'utf8',
    );
    expect(grade.match(/@DisplayName/g)).toHaveLength(grade.match(/@Test/g)!.length);
  });

  it('go 模板：判题清单和测试函数一一对应，起始代码能在练习目录自己跑测试', async () => {
    const root = tempRoot();
    const created = await createLesson({ repoRoot: root, curriculum, id: '1.9', template: 'go' });
    const dir = join(root, created.dir);
    const meta = readLessonJson(join(dir, 'lesson.json'));
    expect(meta.ok ? meta.lesson : meta.issues).toMatchObject({
      language: 'go',
      toolchain: ['go'],
      test: {
        reporter: 'go',
        command: [
          'node',
          '{lesson}/../../../packages/lesson-cli/src/go.ts',
          '{target}',
          '{tests}',
          '{report}',
        ],
      },
    });
    expect(readFileSync(join(dir, 'starter/go.mod'), 'utf8')).toContain(
      'module lesson/1-9-run-state-machine',
    );
    expect(existsSync(join(dir, 'starter/greet_test.go'))).toBe(true);
    const cases = JSON.parse(readFileSync(join(dir, 'tests/cases.json'), 'utf8')) as object;
    const grade = readFileSync(join(dir, 'tests/grade_test.go'), 'utf8');
    expect(Object.keys(cases)).toEqual(
      [...grade.matchAll(/^func (Test\w+)/gm)].map((match) => match[1]),
    );
  });

  it.each(['1.9', 'r.1'])(
    'python 模板（%s）：lesson-kit 的路径依赖从课程目录指向仓库的 packages/lesson-kit-py',
    async (id) => {
      const root = tempRoot();
      const created = await createLesson({
        repoRoot: root,
        curriculum,
        id,
        template: 'python',
        lockPython: false,
      });
      const pyproject = readFileSync(join(root, created.dir, 'pyproject.toml'), 'utf8');
      const path = /^lesson-kit = \{ path = "([^"]+)"/m.exec(pyproject)?.[1];
      expect(path).toBeDefined();
      expect(resolve(root, created.dir, path!)).toBe(join(root, 'packages', 'lesson-kit-py'));
    },
  );

  it('react 模板以 1.7 为准：jsdom + Vitest、Vite 示例页，依赖都走 catalog', async () => {
    const root = tempRoot();
    const created = await createLesson({
      repoRoot: root,
      curriculum,
      id: 'r.1',
      template: 'react',
    });
    expect(created.dir).toBe('lessons/remedial/r-1-narrowing-generics');
    const dir = join(root, created.dir);
    expect(readFileSync(join(dir, 'dev/vitest.config.ts'), 'utf8')).toContain(
      "environment: 'jsdom'",
    );
    expect(existsSync(join(dir, 'starter/index.html'))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      name: string;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe('@mll/lesson-r-1-narrowing-generics');
    expect(Object.values(pkg.devDependencies).every((version) => version === 'catalog:')).toBe(
      true,
    );
  });

  it('目录已存在时拒绝，不覆盖；编号或模板不对时给出说明', async () => {
    const root = tempRoot();
    mkdirSync(join(root, 'lessons/stage-1/1-9-run-state-machine'), { recursive: true });
    await expect(
      createLesson({ repoRoot: root, curriculum, id: '1.9', template: 'node-ts' }),
    ).rejects.toThrow(/已经存在，没有覆盖/);
    await expect(
      createLesson({ repoRoot: root, curriculum, id: '9.9', template: 'node-ts' }),
    ).rejects.toBeInstanceOf(NewLessonError);
    await expect(
      createLesson({ repoRoot: root, curriculum, id: 'R.1', template: 'vue' as 'react' }),
    ).rejects.toThrow(/不认识的模板/);
  });
});
