import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Curriculum } from '@mll/curriculum';
import type { JudgeOutcome, LessonLocation } from '@mll/lesson-cli';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkLessons,
  compareCaseNames,
  compareSnapshotFiles,
  mentionedNames,
  parseLevel,
  parseShard,
  shardLessons,
  judgeSmoke,
  judgeSolution,
  judgeStarter,
  judgeSteps,
  reportPassed,
  unlistedSelfChecks,
  uncheckedOnly,
} from '../src/check.ts';

/** 构造一次跑完的判题：passed 里的用例满足，names 里其余的没满足。 */
function completed(names: string[], passed: string[], commandExitCode?: number): JudgeOutcome {
  const results = names.map((name) =>
    passed.includes(name) ? { name, passed: true } : { name, passed: false, message: '没满足' },
  );
  return {
    kind: 'completed',
    commandExitCode: commandExitCode ?? (results.every((result) => result.passed) ? 0 : 1),
    output: '',
    results,
  };
}

const ALL = ['要求 1', '要求 2', '要求 3'];

describe('judgeStarter', () => {
  it('全部满足、只是测试命令以非 0 退出时，不算符合预期', () => {
    const verdict = judgeStarter(completed(ALL, ALL, 1));
    expect(verdict.ok).toBe(false);
    expect(verdict.summary).toContain('判题测试没有起作用');
  });

  it('跑完且有要求没满足才算符合预期', () => {
    expect(judgeStarter(completed(ALL, ['要求 1'])).ok).toBe(true);
    const verdict = judgeStarter(completed(ALL, ALL));
    expect(verdict.ok).toBe(false);
    expect(verdict.summary).toContain('判题测试没有起作用');
  });

  it('没满足的要求都没有跑到时，不能当作「不通过」', () => {
    const verdict = judgeStarter({
      kind: 'completed',
      commandExitCode: 1,
      output: '',
      results: [
        { name: '要求 1', passed: true },
        { name: '要求 2', passed: false, skipped: true, message: '没有跑到', actual: '退出码 1' },
      ],
    });
    expect(verdict).toMatchObject({
      ok: false,
      summary: expect.stringContaining('结果不可信') as string,
      details: ['✗ 要求 2（没有跑到）：没有跑到；退出码 1'],
    });
  });

  it('超时、没写出报告不能当作「不通过」', () => {
    expect(judgeStarter({ kind: 'timeout', timeoutMs: 1000, output: '卡住了' })).toMatchObject({
      ok: false,
      details: ['卡住了'],
    });
    expect(judgeStarter({ kind: 'no-report', reason: '语法错误', output: '' }).ok).toBe(false);
  });
});

describe('judgeSolution', () => {
  it('全部通过才算通过，没通过时列出没满足的要求', () => {
    expect(judgeSolution(completed(ALL, ALL)).ok).toBe(true);
    expect(judgeSolution(completed(ALL, ['要求 1', '要求 2']))).toMatchObject({
      ok: false,
      details: ['✗ 要求 3：没满足'],
    });
    expect(judgeSolution(completed(ALL, ALL, 1)).ok).toBe(false);
  });

  it('用例都过了但进程到时间还没退出（判题按报告算）时，参考答案算失败', () => {
    const lingered = { ...completed(ALL, ALL), commandExitCode: null, lingered: true };
    const verdict = judgeSolution(lingered);
    expect(verdict.ok).toBe(false);
    expect(verdict.summary).toContain('没关掉的线程、连接或定时器');
  });
});

describe('有一项检查在这台电脑上做不了', () => {
  const unchecked = { what: '竞态检测', reason: '没有 C 编译器' };

  it('参考答案只提醒；CI 上必须真的检查，算失败', () => {
    const outcome = { ...completed(ALL, ALL), unchecked };
    expect(judgeSolution(outcome)).toMatchObject({
      ok: true,
      reminders: ['没有做竞态检测：没有 C 编译器'],
    });
    const strict = judgeSolution(outcome, { requireEveryCheck: true });
    expect(strict).toMatchObject({ ok: false, details: ['没有 C 编译器'] });
    expect(strict.summary).toContain('竞态检测');
  });

  it('要靠它才发现的错误实现、分步条数，没发现时只提醒', () => {
    const missed = { ok: false as const, summary: '判题分不出对错', details: ['「不加锁」放过了'] };
    expect(uncheckedOnly(missed, unchecked)).toEqual({
      ok: true,
      summary: '判题分不出对错，没有做竞态检测，只提醒',
      reminders: ['「不加锁」放过了'],
    });
    const passed = { ok: true as const, summary: '9 份都判为不通过' };
    expect(uncheckedOnly(passed, unchecked)).toBe(passed);
    expect(uncheckedOnly(missed, undefined)).toBe(missed);
  });
});

describe('compareCaseNames', () => {
  it('起始代码因为导入失败只剩一条「测试没能运行」时，判为不一致', () => {
    const starter = completed(['判题测试没能运行（tests/a.test.ts）'], []);
    const verdict = compareCaseNames(
      [{ label: '起始代码', outcome: starter }],
      completed(ALL, ALL),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.ok ? [] : verdict.details).toEqual([
      '起始代码缺少的用例：要求 1；要求 2；要求 3',
      '起始代码多出的用例：判题测试没能运行（tests/a.test.ts）',
    ]);
  });

  it('用例名重复时直接报错', () => {
    const verdict = compareCaseNames(
      [{ label: '起始代码', outcome: completed(['要求 1', '要求 1', '要求 2'], []) }],
      completed(['要求 1', '要求 1', '要求 2'], ['要求 1', '要求 2']),
    );
    expect(verdict.ok ? [] : verdict.details).toEqual([
      '参考答案里有重名的用例：要求 1',
      '起始代码里有重名的用例：要求 1',
    ]);
  });

  it('用例名一致时通过', () => {
    const verdict = compareCaseNames(
      [{ label: '起始代码', outcome: completed(ALL, []) }],
      completed(ALL, ALL),
    );
    expect(verdict).toEqual({ ok: true, summary: '与参考答案一致（3 条）' });
  });
});

describe('judgeSteps', () => {
  const starter = completed(ALL, ['要求 1']);
  const solution = completed(ALL, ALL);

  it('每一步满足的条数与声明一致，且前一步满足的后一步都满足时通过', () => {
    const steps = [{ dir: 'step1', declared: 2, outcome: completed(ALL, ['要求 1', '要求 2']) }];
    expect(judgeSteps(starter, steps, solution).ok).toBe(true);
  });

  it('条数与声明不一致时报出', () => {
    const steps = [{ dir: 'step1', declared: 2, outcome: completed(ALL, ['要求 1']) }];
    const verdict = judgeSteps(starter, steps, solution);
    expect(verdict.ok ? [] : verdict.details[0]).toBe('step1：声明满足 2 条，实际满足 1 条');
  });

  it('少了几条时列出没满足的要求、说明，前一步满足过的单独标出，并附判题输出的末尾', () => {
    const outcome = {
      ...completed(ALL, ['要求 2']),
      output: '子进程没有启动',
    };
    const verdict = judgeSteps(starter, [{ dir: 'step1', declared: 2, outcome }], solution);
    const text = verdict.ok ? '' : verdict.details.join('\n');
    expect(text).toContain('少了 1 条');
    expect(text).toContain('✗ 要求 1（起始代码 已经满足）：没满足');
    expect(text).toContain('✗ 要求 3：没满足');
    expect(text).not.toContain('✗ 要求 2');
    expect(text).toContain('子进程没有启动');
  });

  it('多了几条时列出比前一步新满足的要求', () => {
    const steps = [
      { dir: 'step1', declared: 1, outcome: completed(ALL, ['要求 1', '要求 3']) },
      { dir: 'step2', declared: 3, outcome: completed(ALL, ALL) },
    ];
    const verdict = judgeSteps(starter, steps, solution);
    const text = verdict.ok ? '' : verdict.details.join('\n');
    expect(text).toContain('多了 1 条');
    expect(text).toContain('✓ 要求 3');
    expect(text).not.toContain('✓ 要求 1');
  });

  it('前一步满足的要求后一步不满足时报出（包括起始代码到第一步）', () => {
    const steps = [{ dir: 'step1', declared: 2, outcome: completed(ALL, ['要求 2', '要求 3']) }];
    const verdict = judgeSteps(starter, steps, solution);
    expect(verdict.ok ? [] : verdict.details).toEqual(['起始代码 满足、step1 反而不满足：要求 1']);
  });
});

describe('演示冒烟', () => {
  it('写明是哪条命令、为什么不算通过、最后几行输出', () => {
    const output = Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 行`).join('\n');
    const verdict = judgeSmoke([
      { command: 'node a.mjs', output: '' },
      { command: 'python demo.py', problem: '退出码是 1，应为 0', output },
    ]);
    expect(verdict.ok).toBe(false);
    const details = verdict.ok ? [] : verdict.details;
    expect(details[0]).toBe('✗ python demo.py：退出码是 1，应为 0');
    expect(details.slice(1)).toHaveLength(15);
    expect(details.at(-1)).toBe('    第 40 行');
  });

  it('有 judge_checks/ 却没列在 smoke 里时提醒，列了或没有这个目录时不说', () => {
    const lessonDir = mkdtempSync(join(tmpdir(), 'self-check-'));
    try {
      const at = (smoke?: { command: string[] }[]) =>
        unlistedSelfChecks({ lessonDir, meta: { smoke } } as unknown as LessonLocation);
      expect(at()).toBeUndefined();
      mkdirSync(join(lessonDir, 'judge_checks'));
      expect(at()).toMatchObject({
        ok: true,
        reminders: [expect.stringContaining('judge_checks/')] as unknown,
      });
      expect(at([{ command: ['pytest', '{lesson}/judge_checks'] }])).toBeUndefined();
    } finally {
      rmSync(lessonDir, { recursive: true, force: true });
    }
  });

  it('都符合约定时通过', () => {
    expect(judgeSmoke([{ command: 'node a.mjs', output: '' }]).ok).toBe(true);
  });
});

describe('checkLessons', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** 固定的样例总表：不随仓库里课程上线的进度变化。 */
  function sampleCurriculum(): Curriculum {
    const lesson = (id: string, status: 'published' | 'writing') => ({
      id,
      stage: '1',
      slug: `${id.replace('.', '-')}-sample`,
      title: `样例 ${id}`,
      summary: '讲什么',
      deliverable: '产物',
      kind: 'lesson' as const,
      status,
    });
    return {
      version: 1,
      milestones: [],
      stages: [
        { id: '1', slug: 'stage-1', title: '阶段', goal: '目标', direction: 'A', optional: false },
      ],
      lessons: [lesson('1.1', 'published'), lesson('1.2', 'writing'), lesson('1.3', 'published')],
    };
  }

  it('已上线课程缺少课程目录时记为失败，不调用判题；并行时结果仍按总表顺序', async () => {
    const root = mkdtempSync(join(tmpdir(), 'check-lessons-'));
    roots.push(root);
    mkdirSync(join(root, 'lessons'));
    const calls: string[] = [];
    const reports = await checkLessons(
      root,
      sampleCurriculum(),
      (location, target) => {
        calls.push(`${location.lesson.id}:${target}`);
        return Promise.resolve(completed(ALL, ALL));
      },
      { jobs: 3 },
    );
    expect(calls).toEqual([]);
    expect(reports.map((report) => report.lesson.id)).toEqual(['1.1', '1.3']);
    expect(reports.every((report) => !reportPassed(report))).toBe(true);
    expect(reports[0]?.checks[0]?.verdict.summary).toBe(
      '已上线，但缺少课程目录 lessons/stage-1/1-1-sample',
    );
  });

  /** 1.1 的课程目录：每一项检查都用得上。solutionPasses 为 false 时参考答案判不过 */
  async function checkSample(level: 'base' | 'strength' | 'full', solutionPasses = true) {
    const root = mkdtempSync(join(tmpdir(), 'check-lessons-'));
    roots.push(root);
    const files = {
      'lesson.json': JSON.stringify({
        id: '1.1',
        title: '样例 1.1',
        language: 'typescript',
        prerequisites: [],
        difficulty: 1,
        toolchain: ['node'],
        demo: { command: ['node', 'x'] },
        test: { command: ['node', 'x', '{report}'], reporter: 'junit' },
        steps: [{ dir: 'examples/steps/step1', passed: 1 }],
        smoke: [{ command: ['node', 'x'] }],
      }),
      'starter/a.ts': 'export function a(): number {\n  throw new Error();\n}\n',
      'solution/a.ts': 'export function a(): number {\n  return 1;\n}\n',
      'examples/steps/step1/a.ts': 'export function a(): number {\n  return 1;\n}\n',
      'tests/a.test.ts': '',
      'wrong/cases.json': JSON.stringify({
        cases: ['mistake', 'shortcut'].map((kind, index) => ({
          [kind]: `错法 ${index}`,
          edits: [{ file: 'a.ts', find: 'return 1', replace: `return ${index + 2}` }],
          fails: ['要求 3'],
        })),
      }),
      'correct/cases.json': JSON.stringify({
        cases: [{ title: '换个写法', edits: [{ file: 'a.ts', find: '1;', replace: '0 + 1;' }] }],
      }),
    };
    for (const [name, text] of Object.entries(files)) {
      const path = join(root, 'lessons/stage-1/1-1-sample', name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const judged: string[] = [];
    let smokeRuns = 0;
    const [report] = await checkLessons(
      root,
      sampleCurriculum(),
      (_, target) => {
        const source = readFileSync(join(target, 'a.ts'), 'utf8');
        judged.push(source);
        if (target.endsWith('step1')) return Promise.resolve(completed(ALL, ['要求 1']));
        const right = /return (?:0 \+ )?1;/.test(source) && solutionPasses;
        return Promise.resolve(completed(ALL, right ? ALL : []));
      },
      {
        level,
        only: ['1.1'],
        runSmoke: () => {
          smokeRuns += 1;
          return Promise.resolve([{ command: 'node x', output: '' }]);
        },
      },
    );
    return {
      report: report!,
      labels: report!.checks.map((check) => check.label),
      judged,
      smokeRuns,
    };
  }

  it('两档的检查项不重复，合起来恰好是 full；默认是 full', async () => {
    const [base, strength, full] = [
      await checkSample('base'),
      await checkSample('strength'),
      await checkSample('full'),
    ];
    for (const { report } of [base, strength, full]) {
      expect(report.checks.filter((check) => !check.verdict.ok)).toEqual([]);
    }
    expect(base.labels).toEqual([
      '起始代码',
      '参考答案',
      '用例名',
      '分步快照',
      '快照文件',
      '空实现',
    ]);
    expect(strength.labels).toEqual(['演示冒烟', '错误实现', '其他正确写法']);
    expect([...base.labels, ...strength.labels].sort()).toEqual([...full.labels].sort());
    expect([base.smokeRuns, strength.smokeRuns, full.smokeRuns]).toEqual([0, 1, 1]);
    // 参考答案两档都要判一次，其余的判题各归一档
    expect(base.judged.length + strength.judged.length).toBe(full.judged.length + 1);
    expect(base.report.solutionMs).toBeDefined();
    expect(strength.report.solutionMs).toBeUndefined();
  });

  it('strength 档里参考答案没通过时算失败，不能因为没东西可查就通过', async () => {
    const { report, labels } = await checkSample('strength', false);
    expect(labels).toEqual(['参考答案', '演示冒烟']);
    expect(reportPassed(report)).toBe(false);
    expect(report.checks[0]?.verdict.summary).toContain('没法检查错误实现和其他正确写法');
  });
});

describe('--level', () => {
  it('只认 base、strength、full', () => {
    expect(['base', 'strength', 'full'].map(parseLevel)).toEqual(['base', 'strength', 'full']);
    expect(['', 'all', 'BASE', 'base,strength'].map(parseLevel)).toEqual(
      Array.from({ length: 4 }, () => undefined),
    );
  });

  it('取值不对时报错、给出用法，退出码 2', () => {
    const script = fileURLToPath(new URL('../src/index.ts', import.meta.url));
    const result = spawnSync(process.execPath, [script, '--level', 'all'], { encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--level 应为 base、strength、full 之一，实际为「all」');
    expect(result.stderr).toContain('用法：pnpm check:lessons');
  });
});

describe('快照文件', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('课文没引用的快照文件必须与参考答案或起始代码逐字节相同，引用了的可以不同', () => {
    const lessonDir = mkdtempSync(join(tmpdir(), 'snapshot-'));
    roots.push(lessonDir);
    const write = (path: string, content: string) => {
      mkdirSync(join(lessonDir, path, '..'), { recursive: true });
      writeFileSync(join(lessonDir, path), content);
    };
    write('solution/src/given.ts', '给好的代码');
    write('solution/src/hook.ts', '答案');
    write('solution/src/later.ts', '后面的步骤才改');
    write('starter/src/later.ts', '还没改的');
    write('examples/steps/step1/src/later.ts', '还没改的'); // 与起始代码相同，可以
    write('examples/steps/step1/src/given.ts', '旧版本的给好的代码');
    write('examples/steps/step1/src/hook.ts', '第 1 步');
    write('examples/steps/step1/src/extra.ts', '多出来的');
    // 运行时生成的文件不进仓库，不参与比较
    write('examples/steps/step1/src/__pycache__/given.cpython-315.pyc', '生成的');
    write('examples/steps/step1/src/given.pyc', '生成的');
    write('examples/steps/step1/target/debug/deps/lesson.d', 'Cargo 生成的依赖清单');
    const location = {
      lessonDir,
      solutionDir: join(lessonDir, 'solution'),
      starterDir: join(lessonDir, 'starter'),
    } as unknown as LessonLocation;
    const referenced = new Set([join(lessonDir, 'examples/steps/step1/src/hook.ts')]);
    const expected = [
      'examples/steps/step1/src/extra.ts：课文没有引用它，参考答案和起始代码里也没有同名文件',
      'examples/steps/step1/src/given.ts：课文没有引用它，但和参考答案、起始代码的同名文件都不一致',
    ];
    const verdict = compareSnapshotFiles(location, ['examples/steps/step1'], referenced);
    expect(verdict.ok ? [] : [...verdict.details].sort()).toEqual(expected);
    // 在 git 仓库里时按 .gitignore 判断哪些是生成文件
    writeFileSync(join(lessonDir, '.gitignore'), '__pycache__/\n*.py[cod]\ntarget/\n');
    spawnSync('git', ['init', '-q'], { cwd: lessonDir });
    const inGit = compareSnapshotFiles(location, ['examples/steps/step1'], referenced);
    expect(inGit.ok ? [] : [...inGit.details].sort()).toEqual(expected);
  });

  it('pom.xml 自己的 groupId、artifactId 每份不同，不算不一致；依赖不同照样报出', () => {
    const lessonDir = mkdtempSync(join(tmpdir(), 'snapshot-'));
    roots.push(lessonDir);
    const write = (dir: string, id: string, dependency: string) => {
      mkdirSync(join(lessonDir, dir), { recursive: true });
      writeFileSync(
        join(lessonDir, dir, 'pom.xml'),
        `<project><groupId>com.mll</groupId><artifactId>${id}</artifactId><dependencies><dependency><artifactId>${dependency}</artifactId></dependency></dependencies></project>`,
      );
    };
    write('starter', 'chat-starter', 'junit');
    write('solution', 'chat-solution', 'junit');
    write('examples/steps/step1', 'chat-step1', 'junit');
    write('examples/steps/step2', 'chat-step2', 'testng');
    const location = {
      lessonDir,
      solutionDir: join(lessonDir, 'solution'),
      starterDir: join(lessonDir, 'starter'),
    } as unknown as LessonLocation;
    const steps = ['examples/steps/step1', 'examples/steps/step2'];
    for (const project of [false, true]) {
      const verdict = compareSnapshotFiles(location, steps, new Set(), { project });
      expect(verdict.ok ? [] : verdict.details).toEqual([
        expect.stringContaining('examples/steps/step2/pom.xml：'),
      ]);
    }
  });

  it('实战课：与参考答案或起始代码相同、或在课文行内代码里提到的文件都通过，其余照样报出', () => {
    const lessonDir = mkdtempSync(join(tmpdir(), 'snapshot-'));
    roots.push(lessonDir);
    const write = (path: string, content: string) => {
      mkdirSync(join(lessonDir, path, '..'), { recursive: true });
      writeFileSync(join(lessonDir, path), content);
    };
    write('solution/src/App.tsx', '完成的页面');
    write('starter/src/App.tsx', '起始的页面');
    write('solution/src/useChat.ts', '完成的 Hook');
    write('examples/steps/step1/src/App.tsx', '起始的页面'); // 与起始代码相同
    write('examples/steps/step2/src/App.tsx', '完成的页面'); // 与参考答案相同
    write('examples/steps/step1/src/useChat.ts', '写到一半的 Hook'); // 课文提到了
    write('examples/steps/step1/src/forgotten.ts', '忘了更新的'); // 说不清来历
    const location = {
      lessonDir,
      solutionDir: join(lessonDir, 'solution'),
      starterDir: join(lessonDir, 'starter'),
    } as unknown as LessonLocation;
    const mentioned = mentionedNames(
      [
        '这一步先写 `src/useChat.ts` 里的读取循环。',
        '```ts',
        '// forgotten.ts 只出现在代码块里，不算',
        '```',
      ].join('\n'),
    );
    const verdict = compareSnapshotFiles(
      location,
      ['examples/steps/step1', 'examples/steps/step2'],
      new Set(),
      {
        project: true,
        mentioned,
      },
    );
    expect(verdict.ok ? [] : verdict.details).toEqual([
      'examples/steps/step1/src/forgotten.ts：和参考答案、起始代码的同名文件都不一致，课文正文的行内代码里也没有提到它',
    ]);
    // 讲解课不看课文有没有提到
    const lecture = compareSnapshotFiles(location, ['examples/steps/step1'], new Set());
    expect(lecture.ok).toBe(false);
  });
});

describe('mentionedNames', () => {
  it('取行内代码里的路径和文件名，跳过围栏代码块', () => {
    const names = mentionedNames(
      '改 `./src/useChat.ts`，再看 `App.tsx`。\n```\n`hidden.ts`\n```\n',
    );
    expect([...names].sort()).toEqual(['App.tsx', 'src/useChat.ts', 'useChat.ts']);
  });
});

describe('分片', () => {
  it('解析「第几片/总片数」，写错时返回 undefined', () => {
    expect(parseShard('2/3')).toEqual({ index: 2, total: 3 });
    for (const bad of ['0/3', '4/3', '2', 'a/3', '1/0', '-1/3'])
      expect(parseShard(bad)).toBeUndefined();
  });

  it('所有片合起来恰好覆盖全部课程，不重不漏，各片课程数最多差 1；每次分法相同', () => {
    for (const count of [0, 1, 3, 7, 180]) {
      const lessons = Array.from({ length: count }, (_, index) => `L${index}`);
      for (const total of [1, 2, 3, 5]) {
        const shards = Array.from({ length: total }, (_, index) =>
          shardLessons(lessons, { index: index + 1, total }),
        );
        expect(shards.flat().sort()).toEqual([...lessons].sort());
        const sizes = shards.map((shard) => shard.length);
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
        expect(shardLessons(lessons, { index: 1, total })).toEqual(shards[0]);
      }
    }
  });

  it('课程比片数少时，有的片分不到课', () => {
    expect(shardLessons(['L0'], { index: 2, total: 3 })).toEqual([]);
    expect(shardLessons(['L0', 'L1'], undefined)).toEqual(['L0', 'L1']);
  });
});
