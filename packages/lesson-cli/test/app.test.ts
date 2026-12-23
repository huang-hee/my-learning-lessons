import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:net';
import { removeStaleStaging, renameWithRetry, reset } from '../src/commands/start.ts';
import { findFreePort, isPortInUse } from '../src/ports.ts';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/app.ts';
import { waitingText } from '../src/commands/run.ts';
import { ExitCode } from '../src/exit-codes.ts';
import { ROADMAP_URL } from '../src/lessons.ts';
import { captureOutput, LESSON_PATH, makeContext, makeRepo } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup(edit?: Parameters<typeof makeRepo>[0], published?: Parameters<typeof makeRepo>[1]) {
  const repo = makeRepo(edit, published);
  cleanups.push(repo.cleanup);
  const out = captureOutput();
  return { root: repo.root, out, ctx: makeContext(repo.root, out) };
}

describe('参数与编号', () => {
  it('没有参数时列出可用命令和已上线节数，退出码 2', async () => {
    const { out, ctx } = setup();
    expect(await runCli([], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('doctor [编号]');
    expect(out.text()).toContain(
      `已上线 3 节，完整列表见 ${ROADMAP_URL} 或 curriculum/curriculum.json`,
    );
    expect(out.text()).toContain('例子：pnpm lesson start 1.7');
    // 不逐个列出已上线的课
    expect(out.text()).not.toContain('2.19');
  });

  it('全部上线后提示也只有一行，不列出一百多个编号', async () => {
    const { out, ctx } = setup(undefined, 'all');
    expect(await runCli([], ctx)).toBe(ExitCode.usage);
    expect(await runCli(['start', '9.99'], ctx)).toBe(ExitCode.usage);
    const total = ctx.curriculum.lessons.length;
    expect(out.text()).toContain(`已上线 ${total} 节，完整列表见 ${ROADMAP_URL}`);
    expect(out.text()).not.toMatch(/2\.19|R\.1/);
  });

  it('没有已上线的课程时如实说明', async () => {
    const { out, ctx } = setup(undefined, []);
    expect(await runCli([], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('还没有已上线的课程');
  });

  it('命令写错时给出相近的命令', async () => {
    const { out, ctx } = setup();
    expect(await runCli(['tset', '1.7'], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('你是不是要用 test？');
  });

  it('编号写错时给出相近的编号和已上线课程', async () => {
    const { out, ctx } = setup();
    expect(await runCli(['start', '1.77'], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('没有编号为「1.77」的课程');
    expect(out.text()).toContain('1.7 最小流式对话页');
    expect(out.text()).toContain(`已上线 3 节，完整列表见 ${ROADMAP_URL}`);
    expect(out.text()).not.toContain('3.9');
  });

  it('编写中的课程说明还没有代码', async () => {
    const { out, ctx } = setup();
    expect(await runCli(['start', '1.8'], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('「1.8 增量渲染 Markdown」还在编写中，暂时没有代码');
    expect(out.text()).toContain('已上线 3 节');
  });

  it('所有命令都接受 --verbose', async () => {
    const { ctx, out } = setup();
    expect(await runCli(['doctor', '1.7', '--verbose'], ctx)).not.toBe(ExitCode.usage);
    expect(await runCli(['start', '1.7', '--verbose'], ctx)).toBe(ExitCode.ok);
    expect(await runCli(['reset', '1.7', '--verbose'], ctx)).toBe(ExitCode.ok);
    expect(out.text()).not.toContain('不支持');
  });

  it('命令不支持的选项直接报错', async () => {
    const { out, ctx } = setup();
    expect(await runCli(['start', '1.7', '--mine'], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('start 命令不支持 --mine');
  });

  it('编号可以写成 1-7 或目录名', async () => {
    const { ctx } = setup();
    expect(await runCli(['start', '1-7'], ctx)).toBe(ExitCode.ok);
    expect(await runCli(['reset', '1-7-minimal-chat'], ctx)).toBe(ExitCode.ok);
  });
});

describe('start / reset', () => {
  it('复制起始代码（不含依赖目录），链接课程依赖并写入 tsconfig；已开始过的不覆盖', async () => {
    const { root, out, ctx } = setup();
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);

    const workspace = join(root, 'workspace', '1.7');
    expect(readFileSync(join(workspace, 'src/hook.ts'), 'utf8')).toContain('value');
    expect(realpathSync(join(workspace, 'node_modules'))).toBe(
      realpathSync(join(root, LESSON_PATH, 'node_modules')),
    );
    expect(readlinkSync(join(workspace, 'node_modules'))).not.toMatch(/^\//);
    expect(existsSync(join(workspace, 'node_modules/some-package'))).toBe(true);
    expect(readFileSync(join(workspace, 'tsconfig.json'), 'utf8')).toContain(
      '"extends": "../../lessons/stage-1/1-7-minimal-chat/tsconfig.json"',
    );

    // 第一次 start 的「接下来」里有 reset 的用法
    expect(out.text()).toContain('4. 想从头再来：pnpm lesson reset 1.7');

    writeFileSync(join(workspace, 'src/hook.ts'), '// 我的代码\n');
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(out.text()).toContain('已经开始过');
    expect(readFileSync(join(workspace, 'src/hook.ts'), 'utf8')).toBe('// 我的代码\n');
  });

  it('start / reset 跳过起始代码里的 Python 缓存，reset 保留学习者原有的缓存', async () => {
    const { root, ctx } = setup();
    const workspace = join(root, 'workspace/1.7');
    const names = ['__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache'];
    for (const name of names) {
      mkdirSync(join(root, LESSON_PATH, 'starter/src', name));
    }

    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    for (const name of names) expect(existsSync(join(workspace, 'src', name))).toBe(false);
    mkdirSync(join(workspace, 'src/.mypy_cache'));
    writeFileSync(join(workspace, 'src/.mypy_cache/local'), 'learner cache');

    expect(await runCli(['reset', '1.7'], ctx)).toBe(ExitCode.ok);
    for (const name of names) expect(existsSync(join(workspace, 'src', name))).toBe(false);
    const [backup] = readdirSync(join(root, 'workspace/.backup'));
    expect(
      readFileSync(join(root, 'workspace/.backup', backup!, 'src/.mypy_cache/local'), 'utf8'),
    ).toBe('learner cache');
  });

  it('复制中途失败时不留下半成品，下次 start 仍能正常开始；意外错误给出中文说明，退出码 3', async () => {
    const { root, out, ctx } = setup();
    const secret = join(root, LESSON_PATH, 'starter/src/locked.ts');
    writeFileSync(secret, '');
    chmodSync(secret, 0o000);
    try {
      expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.environment);
      expect(out.text()).toContain('没有权限访问');
      expect(existsSync(join(root, 'workspace', '1.7'))).toBe(false);
      expect(readdirSync(join(root, 'workspace'))).toEqual([]);
    } finally {
      chmodSync(secret, 0o644);
    }
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
  });

  it('workspace 目录是普通权限，不是临时目录的 0700；以前中断留下的临时目录会被清掉', async () => {
    const { root, ctx } = setup();
    const stale = join(root, 'workspace', '.tmp-1.7-old');
    mkdirSync(stale, { recursive: true });
    const old = new Date(Date.now() - 60 * 60_000);
    utimesSync(stale, old, old);
    const fresh = join(root, 'workspace', '.tmp-1.7-running');
    mkdirSync(fresh);
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(statSync(join(root, 'workspace', '1.7')).mode & 0o777).toBe(0o777 & ~process.umask());
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  it('清理临时目录时，失效的 .tmp-* 链接也能删掉，不会报错退出', () => {
    const { root } = setup();
    const workspace = join(root, 'workspace');
    mkdirSync(workspace, { recursive: true });
    const dangling = join(workspace, '.tmp-1.7-dangling');
    symlinkSync(join(root, 'gone'), dangling);
    const old = new Date(Date.now() - 60 * 60_000);
    lutimesSync(dangling, old, old);
    expect(() => removeStaleStaging(workspace, '1.7')).not.toThrow();
    expect(() => lstatSync(dangling)).toThrow();
  });

  it('Windows 上改名遇到占用时有限次重试，其他系统直接报错', () => {
    const { root } = setup();
    const from = join(root, 'from');
    const lockedParent = join(root, 'locked');
    mkdirSync(from);
    mkdirSync(lockedParent);
    chmodSync(lockedParent, 0o500);
    try {
      const started = Date.now();
      expect(() =>
        renameWithRetry(from, join(lockedParent, 'to'), { windows: true, delaysMs: [30, 30] }),
      ).toThrow(/EACCES|EPERM/);
      // 两次重试各等 30 毫秒
      expect(Date.now() - started).toBeGreaterThanOrEqual(55);
      expect(() => renameWithRetry(from, join(lockedParent, 'to'), { windows: false })).toThrow(
        /EACCES|EPERM/,
      );
    } finally {
      chmodSync(lockedParent, 0o700);
    }
    renameWithRetry(from, join(lockedParent, 'to'), { windows: true, delaysMs: [] });
    expect(existsSync(join(lockedParent, 'to'))).toBe(true);
  });

  it('已经开始过时只补齐编辑器环境，不碰学习者的文件', async () => {
    const { root, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    const workspace = join(root, 'workspace', '1.7');
    writeFileSync(join(workspace, 'src/hook.ts'), '// 我的代码\n');
    rmSync(join(workspace, 'node_modules'));
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(readFileSync(join(workspace, 'src/hook.ts'), 'utf8')).toBe('// 我的代码\n');
    expect(existsSync(join(workspace, 'node_modules/some-package'))).toBe(true);
  });

  it('课程依赖被练习目录里的 pnpm 安装换掉时，判题和 doctor 都说明怎么恢复', async () => {
    const { root, out, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    writeFileSync(join(root, 'workspace/1.7/node_modules/.modules.yaml'), 'layoutVersion: 5\n');
    expect(await runCli(['test', '1.7'], ctx)).toBe(ExitCode.environment);
    await runCli(['doctor', '1.7'], ctx);
    expect(out.text().match(/pnpm install --force/g)).toHaveLength(2);
  });

  it('练习目录里的 npm install 删掉了链接时，doctor、test、demo --mine 都说明怎么恢复，start 补好链接', async () => {
    const { root, out, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    const link = join(root, 'workspace/1.7/node_modules');
    rmSync(link); // npm install 先删掉不是目录的 node_modules，离线或失败时就什么都不剩
    expect(await runCli(['doctor', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(await runCli(['test', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(await runCli(['demo', '1.7', '--mine'], ctx)).toBe(ExitCode.environment);
    expect(out.text().match(/链接不见了（workspace\/1\.7\/node_modules）/g)).toHaveLength(3);
    expect(out.text().match(/运行 pnpm lesson start 1\.7 重新建好链接/g)).toHaveLength(3);
    // 只影响自己的代码：参考答案照常判题
    expect(await runCli(['test', '1.7', '--solution'], ctx)).toBe(ExitCode.ok);

    out.lines.length = 0;
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(out.text()).toContain('已重新建好 workspace/1.7/node_modules');
    expect(realpathSync(link)).toBe(realpathSync(join(root, LESSON_PATH, 'node_modules')));
    out.lines.length = 0;
    expect(await runCli(['doctor', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(out.text()).toContain('✓ 练习目录的依赖链接到课程目录（workspace/1.7/node_modules）');
  });

  it('练习目录里装了一份自己的依赖时，说明删哪个目录再 start，自己不删', async () => {
    const { root, out, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    const modules = join(root, 'workspace/1.7/node_modules');
    rmSync(modules);
    mkdirSync(join(modules, 'typescript'), { recursive: true });
    writeFileSync(join(modules, 'typescript/package.json'), '{}');
    expect(await runCli(['test', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(await runCli(['doctor', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(out.text().match(/删掉这个 node_modules 目录/g)).toHaveLength(2);

    out.lines.length = 0;
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(out.text()).toContain('删掉这个 node_modules 目录');
    expect(out.text()).not.toContain('已重新建好');
    expect(lstatSync(modules).isSymbolicLink()).toBe(false);
    expect(existsSync(join(modules, 'typescript/package.json'))).toBe(true);
  });

  it('练习目录的 node_modules 指向别处时，说明只删链接本身', async () => {
    const { root, out, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    const link = join(root, 'workspace/1.7/node_modules');
    rmSync(link);
    symlinkSync(elsewhere, link, 'dir');
    expect(await runCli(['demo', '1.7', '--mine'], ctx)).toBe(ExitCode.environment);
    expect(out.text()).toContain('只删掉这个链接本身（不要删它指向的目录）');
    expect(realpathSync(link)).toBe(realpathSync(elsewhere));
  });

  it('同一秒内连续 reset，备份目录名不冲突；输出说明备份不能直接运行', async () => {
    const { root, out, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    const now = new Date(2026, 0, 2, 3, 4, 5);
    expect(reset(ctx, '1.7', now)).toBe(ExitCode.ok);
    expect(reset(ctx, '1.7', now)).toBe(ExitCode.ok);
    expect(readdirSync(join(root, 'workspace/.backup')).sort()).toEqual([
      '1.7-20260102-030405',
      '1.7-20260102-030405-2',
    ]);
    expect(out.text()).toContain('不能直接在那里运行和判题');
  });

  it('复制 Maven 起始代码时去掉 artifactId 的 -starter，依赖里的 spring-boot-starter 不动', async () => {
    const { root, ctx } = setup();
    const module = (name: string, more = '') =>
      `<project>\n  <parent>\n    <groupId>com.mll</groupId>\n    <artifactId>chat-starter</artifactId>\n  </parent>\n  <artifactId>${name}</artifactId>\n${more}</project>\n`;
    const dependency =
      '  <dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter</artifactId></dependency></dependencies>\n';
    const starter = join(root, LESSON_PATH, 'starter');
    mkdirSync(join(starter, 'core'));
    const parent = `<project>\n  <!-- <artifactId>old-starter</artifactId> -->\n  <groupId>com.mll</groupId>\n  <artifactId>chat-starter</artifactId>\n${dependency}</project>\n`;
    writeFileSync(join(starter, 'pom.xml'), parent);
    writeFileSync(join(starter, 'core/pom.xml'), module('core-starter', dependency));

    for (const command of ['start', 'reset']) {
      expect(await runCli([command, '1.7'], ctx)).toBe(ExitCode.ok);
      const copied = (file: string) => readFileSync(join(root, 'workspace/1.7', file), 'utf8');
      expect(copied('pom.xml')).toBe(parent.replace('chat-starter', 'chat'));
      expect(copied('core/pom.xml')).toBe(
        module('core', dependency).replace('chat-starter', 'chat'),
      );
    }
    expect(readFileSync(join(starter, 'pom.xml'), 'utf8')).toBe(parent);
  });

  it('reset 先备份再恢复起始代码', async () => {
    const { root, ctx } = setup();
    await runCli(['start', '1.7'], ctx);
    const workspace = join(root, 'workspace', '1.7');
    writeFileSync(join(workspace, 'src/hook.ts'), '// 我的代码\n');

    expect(await runCli(['reset', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(readFileSync(join(workspace, 'src/hook.ts'), 'utf8')).toContain('value');
    const [backup] = readdirSync(join(root, 'workspace/.backup'));
    expect(backup).toMatch(/^1\.7-\d{8}-\d{6}$/);
    expect(readFileSync(join(root, 'workspace/.backup', backup!, 'src/hook.ts'), 'utf8')).toBe(
      '// 我的代码\n',
    );
  });
});

describe('test', () => {
  it('还没有 start 时提示先开始，退出码 2', async () => {
    const { out, ctx } = setup();
    expect(await runCli(['test', '1.7'], ctx)).toBe(ExitCode.usage);
    expect(out.text()).toContain('pnpm lesson start 1.7');
  });

  it('限时放宽过的课，写明最多等多久', () => {
    expect(waitingText()).toBe('正在判题，通常不到 1 分钟……');
    expect(waitingText(300_000)).toBe('正在判题，这节课要久一些，最多等 5 分钟……');
  });

  it('--starter 不通过、--solution 通过', async () => {
    const { ctx } = setup();
    expect(await runCli(['test', '1.7', '--starter'], ctx)).toBe(ExitCode.failed);
    expect(await runCli(['test', '1.7', '--solution'], ctx)).toBe(ExitCode.ok);
  });

  it('代码一加载就报错时算学习者的问题，退出码 1，并说明判题测试没能运行', async () => {
    const { root, out, ctx } = setup();
    writeFileSync(join(root, LESSON_PATH, 'starter/mode.txt'), 'import-error');
    expect(await runCli(['test', '1.7', '--starter'], ctx)).toBe(ExitCode.failed);
    expect(out.text()).toContain('正在判题，通常不到 1 分钟');
    expect(out.text()).toContain('判题测试没能运行：');
    expect(out.text()).toContain('SyntaxError: Unexpected token');
    expect(out.text()).toContain('判题测试没能运行，还不知道各条要求的情况');
  });

  it('判题命令没有写出报告时算环境问题，退出码 3，并附上测试工具的输出', async () => {
    const { root, out, ctx } = setup();
    writeFileSync(join(root, LESSON_PATH, 'starter/mode.txt'), 'crash');
    expect(await runCli(['test', '1.7', '--starter'], ctx)).toBe(ExitCode.environment);
    expect(out.text()).toContain('SyntaxError: boom');
    expect(out.text()).toContain('代码让测试进程提前结束了');
    expect(out.text()).toContain('测试工具本身没跑起来');
  });

  it('缺少课程需要的工具时退出码 3，并给出官方安装链接', async () => {
    if (spawnSync('go', ['version']).error === undefined) return; // 本机装了 Go 时跳过
    const { out, ctx } = setup((lesson) => {
      lesson.toolchain = ['node', 'go'];
    });
    expect(await runCli(['test', '1.7', '--solution'], ctx)).toBe(ExitCode.environment);
    expect(out.text()).toContain('https://go.dev/doc/install');
  });

  it('--solution 与 --starter 不能同时用', async () => {
    const { ctx } = setup();
    expect(await runCli(['test', '1.7', '--solution', '--starter'], ctx)).toBe(ExitCode.usage);
  });
});

describe('Python 字节码', () => {
  const python = spawnSync('uv', ['python', 'find', '--no-project', '--', '>=3.12'], {
    encoding: 'utf8',
  }).stdout?.trim();

  it.skipIf(!python).each(['test', 'demo'])(
    '%s 用源码执行同一秒内的等长修改，保留现有缓存',
    async (command) => {
      const code = [
        'import os, sys',
        'from pathlib import Path',
        'sys.path.insert(0, os.environ["LESSON_TARGET"])',
        'from exercise import VALUE',
        'ok = VALUE == "new"',
        'if len(sys.argv) > 1:',
        '    failure = "" if ok else "<failure>stale bytecode</failure>"',
        `    Path(sys.argv[1]).write_text('<testsuite><testcase name="读到新源码">' + failure + '</testcase></testsuite>', encoding="utf-8")`,
        'raise SystemExit(0 if ok else 1)',
      ].join('\n');
      const run = [
        'uv',
        'run',
        '--no-project',
        '--offline',
        '--no-python-downloads',
        '--python',
        python,
        'python',
        '-c',
        code,
      ];
      const { root, out, ctx } = setup((lesson) => {
        lesson.language = 'python';
        lesson.toolchain = ['uv'];
        lesson.demo.command = run;
        lesson.test.command = [...run, '{report}'];
      });
      const workspace = join(root, 'workspace/1.7');
      mkdirSync(workspace, { recursive: true });
      const source = join(workspace, 'exercise.py');
      const time = new Date('2025-01-01T00:00:00.000Z');
      writeFileSync(source, 'VALUE = "old"\n');
      utimesSync(source, time, time);
      const env = { ...ctx.env, PYTHONPYCACHEPREFIX: '', PYTHONDONTWRITEBYTECODE: '' };
      const warm = spawnSync(python, ['-B', '-m', 'py_compile', source], {
        env,
        encoding: 'utf8',
      });
      expect(warm.status, warm.stderr).toBe(0);
      const cache = join(workspace, '__pycache__');
      const [pyc] = readdirSync(cache);
      const original = readFileSync(join(cache, pyc!));

      writeFileSync(source, 'VALUE = "new"\n');
      utimesSync(source, time, time);
      const stale = spawnSync(python, ['-B', '-c', 'from exercise import VALUE; print(VALUE)'], {
        cwd: workspace,
        env,
        encoding: 'utf8',
      });
      expect(stale.stdout.trim()).toBe('old');

      const args = command === 'demo' ? ['demo', '1.7', '--mine'] : ['test', '1.7'];
      expect(await runCli(args, { ...ctx, env }), out.text()).toBe(ExitCode.ok);
      expect(readdirSync(cache)).toEqual([pyc]);
      expect(readFileSync(join(cache, pyc!))).toEqual(original);
    },
  );
});

describe('demo', () => {
  let server: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function occupyPort(): Promise<number> {
    server = createServer();
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return typeof address === 'object' && address !== null ? address.port : 0;
  }

  it('端口被占用时给出端口和改端口的方法，建议的端口确实空闲，退出码 3', async () => {
    const port = await occupyPort();
    const { out, ctx } = setup((lesson) => {
      lesson.demo = { command: ['node', '-e', '0'], port };
    });
    expect(await runCli(['demo', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(out.text()).toContain(`端口 ${port} 已被占用`);
    const suggested = Number(/--port (\d+)/.exec(out.text())?.[1]);
    expect(suggested).toBeGreaterThan(0);
    expect(await isPortInUse(suggested)).toBe(false);
  });

  it('lesson.json 写了 hint 时用它说明怎么访问，而不是提示打开根路径', async () => {
    const port = await findFreePort();
    const { out, ctx } = setup((lesson) => {
      lesson.demo = {
        command: ['node', '-e', '0'],
        port,
        hint: '用 curl http://localhost:{port}/healthz 访问',
      };
    });
    expect(await runCli(['demo', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(out.text()).toContain(`用 curl http://localhost:${port}/healthz 访问`);
    expect(out.text()).not.toContain('打开 http://');
  });

  it('环境变量 MOCK_LLM_PORT 不是端口号时说明原因，退出码 3', async () => {
    const { out, ctx } = setup((lesson) => {
      lesson.demo = { command: ['node', '-e', '0'], needsMockLlm: true };
    });
    mkdirSync(join(ctx.repoRoot, 'packages/mock-llm/src'), { recursive: true });
    writeFileSync(join(ctx.repoRoot, 'packages/mock-llm/src/cli.ts'), '');
    const env: NodeJS.ProcessEnv = { ...ctx.env, MOCK_LLM_PORT: 'abc' };
    delete env['LLM_BASE_URL'];
    expect(await runCli(['demo', '1.7'], { ...ctx, env })).toBe(ExitCode.environment);
    expect(out.text()).toContain('MOCK_LLM_PORT 应为 1～65535 的整数');
  });

  it('运行参考答案，把被测目录和端口传给示例', async () => {
    const { ctx, root } = setup((lesson) => {
      lesson.demo = {
        command: [
          'node',
          '-e',
          'require("fs").writeFileSync("seen.txt", process.env.LESSON_TARGET + "|" + process.argv[1])',
          '{port}',
        ],
        port: 4999,
      };
    });
    const port = await findFreePort();
    expect(await runCli(['demo', '1.7', '--port', String(port)], ctx)).toBe(ExitCode.ok);
    const seen = readFileSync(join(root, LESSON_PATH, 'solution/seen.txt'), 'utf8');
    expect(seen).toBe(`${join(root, LESSON_PATH, 'solution')}|${port}`);
  });

  it('示例异常退出时退出码 1', async () => {
    const { ctx } = setup((lesson) => {
      lesson.demo = { command: ['node', '-e', 'process.exit(5)'] };
    });
    expect(await runCli(['demo', '1.7'], ctx)).toBe(ExitCode.failed);
  });

  it('需要模拟模型、仓库里却没有时说明原因，退出码 3', async () => {
    const { out, ctx } = setup((lesson) => {
      lesson.demo = { command: ['node', '-e', '0'], needsMockLlm: true };
    });
    const env = { ...ctx.env };
    delete env['LLM_BASE_URL'];
    expect(await runCli(['demo', '1.7'], { ...ctx, env })).toBe(ExitCode.environment);
    expect(out.text()).toContain('需要模拟模型服务');
  });
});

describe('课程要用的服务（lesson.json 的 services）', () => {
  // 设置了却连不上的地址：检查一定判为没有可用来源，不受本机装没装 PostgreSQL、Redis 影响
  const unreachable = {
    TEST_DATABASE_URL: 'postgres://postgres:secret@127.0.0.1:1/postgres',
    TEST_REDIS_URL: 'redis://127.0.0.1:1',
  };

  function withServices() {
    const repo = setup((lesson) => {
      lesson.services = ['postgres', 'redis'];
    });
    return { ...repo, ctx: { ...repo.ctx, env: { ...repo.ctx.env, ...unreachable } } };
  }

  it('判题前先检查，没有可用来源时说明原因和办法，不开始判题，退出码 3', async () => {
    const { out, ctx } = withServices();
    expect(await runCli(['test', '1.7', '--solution'], ctx)).toBe(ExitCode.environment);
    const text = out.text();
    expect(text).toContain(
      '1.7 最小流式对话页 的判题和示例要用 PostgreSQL、Redis，现在还没有可用的。',
    );
    expect(text).toContain('环境变量 TEST_DATABASE_URL 设置了，但用不了');
    expect(text).toContain('环境变量 TEST_REDIS_URL 设置了，但用不了');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('正在判题');
  });

  it('示例同样先检查', async () => {
    const { out, ctx } = withServices();
    expect(await runCli(['demo', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(out.text()).toContain('现在还没有可用的');
    expect(out.text()).not.toContain('运行示例');
  });

  it('start 照常复制代码，只提醒判题前准备好，退出码 0', async () => {
    const { root, out, ctx } = withServices();
    expect(await runCli(['start', '1.7'], ctx)).toBe(ExitCode.ok);
    expect(existsSync(join(root, 'workspace', '1.7', 'src/hook.ts'))).toBe(true);
    expect(out.text()).toContain('现在还没有可用的');
    expect(out.text()).toContain('判题和运行示例之前按上面的办法准备好');
  });

  it('doctor <编号>：要用的服务缺了算失败，并列出找过的地方', async () => {
    const { out, ctx } = withServices();
    expect(await runCli(['doctor', '1.7'], ctx)).toBe(ExitCode.environment);
    expect(out.text()).toContain('✗ PostgreSQL：还没有可用的');
    expect(out.text()).toContain('改正这个地址，或者去掉 TEST_DATABASE_URL');
  });

  it('doctor 不写编号：缺服务只提醒哪一节要用，不计入失败', async () => {
    const { out, ctx } = withServices();
    await runCli(['doctor'], ctx);
    const text = out.text();
    expect(text).toContain(
      '- PostgreSQL：还没有可用的（1.7 要用，学到 1.7 之前准备好即可；pnpm lesson doctor 1.7 会列出找过的地方和安装办法）',
    );
    expect(text).toContain('环境变量 TEST_REDIS_URL 设置了，但用不了');
    expect(text).not.toMatch(/✗ (PostgreSQL|Redis)/);
  });

  it('课程没有声明 services 时不检查，也不显示', async () => {
    const { out, ctx } = setup();
    const env = { ...ctx.env, ...unreachable };
    expect(await runCli(['doctor', '1.7'], { ...ctx, env })).toBe(ExitCode.ok);
    expect(out.text()).not.toContain('PostgreSQL');
  });
});
