import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { withLessonBin, withoutPnpmExec } from '../src/command.ts';
import { ExitCode } from '../src/exit-codes.ts';
import { judge, judgeExitCode } from '../src/judge.ts';
import type { LessonJson } from '../src/lesson-json.ts';
import { locateLesson } from '../src/lessons.ts';
import { runSmoke } from '../src/smoke.ts';
import { makeContext, makeRepo } from './helpers.ts';

const repos: { cleanup(): void }[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function setup(edit?: (lesson: LessonJson) => void) {
  const repo = makeRepo(edit);
  repos.push(repo);
  const location = locateLesson(repo.root, makeContext(repo.root).curriculum, '1.7');
  return { root: repo.root, location };
}

/** 在课程目录装一个假的命令行工具，运行时执行 code */
function installBin(lessonDir: string, name: string, code: string): string {
  const bin = join(lessonDir, 'node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  const script = join(bin, `${name}.cjs`);
  writeFileSync(script, code);
  writeFileSync(join(bin, name), `#!/bin/sh\nexec node "${script}" "$@"\n`);
  writeFileSync(join(bin, `${name}.cmd`), `@node "%~dp0\\${name}.cjs" %*\r\n`);
  chmodSync(join(bin, name), 0o755);
  return join(bin, name);
}

const smokeOf = (smoke: LessonJson['smoke']) => (lesson: LessonJson) => {
  lesson.smoke = smoke;
};

describe('lesson.json 里的 pnpm exec', () => {
  it('换成课程目录里的可执行文件，其他命令不动', () => {
    const { location } = setup();
    const bin = installBin(location.lessonDir, 'vitest', '');
    expect(withoutPnpmExec(['pnpm', 'exec', 'vitest', 'run'], location.lessonDir)).toEqual([
      bin,
      'run',
    ]);
    expect(withoutPnpmExec(['node', 'a.mjs'], location.lessonDir)).toEqual(['node', 'a.mjs']);
  });

  it('把课程目录的 .bin 放到 PATH 最前面，沿用系统原来的变量名', () => {
    const { location } = setup();
    const bin = dirname(installBin(location.lessonDir, 'vitest', ''));
    const env = withLessonBin({ Path: '/usr/bin' }, location.lessonDir);
    expect(Object.keys(env)).toEqual(['Path']);
    expect(env['Path']!.startsWith(bin)).toBe(true);
  });

  it('判题不经过 pnpm：PATH 上的 pnpm 一运行就失败，判题照样完成', async () => {
    const { location } = setup((lesson) => {
      lesson.test.command = ['pnpm', 'exec', 'judge', '{tests}/runner.mjs', '{target}', '{report}'];
    });
    installBin(location.lessonDir, 'pnpm', 'process.exit(9)');
    installBin(
      location.lessonDir,
      'judge',
      "const [file, ...args] = process.argv.slice(2);\nprocess.exit(require('node:child_process').spawnSync('node', [file, ...args]).status);",
    );
    const outcome = await judge(location, { targetDir: location.solutionDir, env: process.env });
    expect(judgeExitCode(outcome)).toBe(ExitCode.ok);
  });

  it('课程目录里没有这个命令时算环境问题，说明先运行哪条命令', async () => {
    const { location } = setup((lesson) => {
      lesson.test.command = ['pnpm', 'exec', 'vitest', 'run', '{report}'];
    });
    const outcome = await judge(location, { targetDir: location.solutionDir, env: process.env });
    expect(judgeExitCode(outcome)).toBe(ExitCode.environment);
    expect('reason' in outcome && outcome.reason).toContain('运行 pnpm install');
  });
});

describe('runSmoke', () => {
  const run = async (smoke: LessonJson['smoke'], env: NodeJS.ProcessEnv = process.env) => {
    const { root, location } = setup(smokeOf(smoke));
    return (await runSmoke(root, location, env)).map(({ problem, output }) => ({
      problem,
      output,
    }));
  };

  it('在参考答案上运行示例和别的命令，退出码和输出都符合时没有问题', async () => {
    const [demo, other] = await run([
      { command: 'demo', output: ['solution'] },
      { command: ['node', '-e', 'process.exit(3)'], exitCode: 3 },
    ]);
    expect(demo?.problem).toBeUndefined();
    expect(other?.problem).toBeUndefined();
  });

  it('退出码不对、输出里少了要有的文字、超时没有结束，都说明原因并带上输出', async () => {
    const results = await run([
      { command: ['node', '-e', 'console.error("坏了"); process.exit(1)'] },
      { command: ['node', '-e', 'console.log("模型回了文字")'], output: ['模型', 'tool_calls'] },
      {
        command: ['node', '-e', 'console.log("开始"); setInterval(Date.now, 1000)'],
        timeoutMs: 1500,
      },
      { command: ['no-such-command-mll'] },
    ]);
    expect(results.map(({ problem }) => problem)).toEqual([
      '退出码是 1，应为 0',
      '输出里没有「tool_calls」',
      '超过 1.5 秒没有结束',
      expect.stringContaining('无法启动'),
    ]);
    expect(results[0]?.output).toContain('坏了');
    expect(results[2]?.output).toContain('开始');
  });

  it('需要时启动模拟模型，终端里设的真实模型地址和密钥不带进去', async () => {
    const { root, location } = setup(
      smokeOf([
        {
          command: [
            'node',
            '-e',
            'fetch(process.env.LLM_BASE_URL).then((r) => r.text()).then((t) => console.log(t, process.env.LLM_API_KEY))',
          ],
          needsMockLlm: true,
          output: ['模拟模型 undefined'],
        },
      ]),
    );
    const mock = join(root, 'packages/mock-llm/src/cli.ts');
    mkdirSync(dirname(mock), { recursive: true });
    writeFileSync(
      mock,
      "require('node:http').createServer((_, res) => res.end('模拟模型')).listen(Number(process.env.MOCK_LLM_PORT), '127.0.0.1');\n",
    );
    const env = { ...process.env, LLM_BASE_URL: 'http://127.0.0.1:1/v1', LLM_API_KEY: 'test-key' };
    const [result] = await runSmoke(root, location, env);
    expect(result?.output).toContain('模拟模型');
    expect(result?.problem).toBeUndefined();
  }, 30_000);
});
