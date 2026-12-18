import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CliContext } from '../context.ts';
import { CliError, ExitCode, type ExitCodeValue } from '../exit-codes.ts';
import { judge, judgeExitCode, printJudgeOutcome } from '../judge.ts';
import { locateLesson, type LessonLocation } from '../lessons.ts';
import { startMockLlm, type MockLlmHandle } from '../mock-llm.ts';
import { fillPlaceholders } from '../placeholders.ts';
import { findFreePortAfter, isPortInUse, portInUseMessage } from '../ports.ts';
import { isInterrupted, spawnManaged } from '../process.ts';
import { isolatedPythonBytecode } from '../python-bytecode.ts';
import {
  displayPath,
  ensureDirectory,
  ensureLessonDependencies,
  ensureServices,
  ensureToolchain,
  ensureWorkspaceDependencies,
} from './shared.ts';

export type TargetKind = 'mine' | 'solution' | 'starter';

const TARGET_LABELS: Record<TargetKind, string> = {
  mine: '你的代码',
  solution: '参考答案',
  starter: '起始代码',
};

function targetDirOf(ctx: CliContext, location: LessonLocation, kind: TargetKind): string {
  const { id } = location.lesson;
  if (kind === 'mine') {
    if (!existsSync(location.workspaceDir)) {
      throw new CliError(
        `还没有开始 ${id}：${displayPath(ctx, location.workspaceDir)} 不存在。先运行 pnpm lesson start ${id}`,
        ExitCode.usage,
      );
    }
    return location.workspaceDir;
  }
  const dir = kind === 'solution' ? location.solutionDir : location.starterDir;
  ensureDirectory(ctx, dir, kind === 'solution' ? '参考答案目录' : '起始代码目录');
  return dir;
}

export interface TestOptions {
  target: TargetKind;
  verbose: boolean;
}

/** 判题：默认判 workspace 里自己的代码，--solution / --starter 判参考答案 / 起始代码。 */
export async function test(
  ctx: CliContext,
  input: string,
  options: TestOptions,
): Promise<ExitCodeValue> {
  const location = locateLesson(ctx.repoRoot, ctx.curriculum, input);
  const targetDir = targetDirOf(ctx, location, options.target);
  ensureToolchain(ctx, location);
  ensureLessonDependencies(ctx, location);
  if (options.target === 'mine') ensureWorkspaceDependencies(ctx, location);
  await ensureServices(ctx, location);

  const { out } = ctx;
  const { id, title } = location.lesson;
  out.log(
    out.paint(
      'strong',
      `判题 ${id} ${title} · ${TARGET_LABELS[options.target]}（${displayPath(ctx, targetDir)}）`,
    ),
  );
  out.log(out.paint('muted', '正在判题，通常不到 1 分钟……'));
  out.log();

  const outcome = await judge(location, { targetDir, env: ctx.env });
  if (isInterrupted()) return ExitCode.interrupted;
  const flag = options.target === 'mine' ? '' : ` --${options.target}`;
  printJudgeOutcome(outcome, out, {
    verbose: options.verbose,
    retryCommand: `pnpm lesson test ${id}${flag}`,
    dirs: { lessonDir: location.lessonDir, targetDir, repoRoot: ctx.repoRoot },
    ...(options.target === 'mine' ? { solutionHint: displayPath(ctx, location.solutionDir) } : {}),
  });
  return judgeExitCode(outcome);
}

export interface DemoOptions {
  mine: boolean;
  port?: number;
}

/**
 * 运行示例：默认运行参考答案，--mine 运行自己的代码。
 * 需要模拟模型的课程先启动 mock-llm；示例结束或 Ctrl+C 时连同模拟模型一起结束。
 */
export async function demo(
  ctx: CliContext,
  input: string,
  options: DemoOptions,
): Promise<ExitCodeValue> {
  const location = locateLesson(ctx.repoRoot, ctx.curriculum, input);
  const kind: TargetKind = options.mine ? 'mine' : 'solution';
  const targetDir = targetDirOf(ctx, location, kind);
  ensureToolchain(ctx, location);
  ensureLessonDependencies(ctx, location);
  if (kind === 'mine') ensureWorkspaceDependencies(ctx, location);
  await ensureServices(ctx, location);

  const { out } = ctx;
  const { id, title } = location.lesson;
  const defaultPort = location.meta.demo.port ?? undefined;
  if (options.port !== undefined && defaultPort === undefined) {
    out.log(out.paint('warning', `${id} 的示例不监听端口，--port 不起作用。`));
  }
  const port = defaultPort === undefined ? undefined : (options.port ?? defaultPort);
  if (port !== undefined && (await isPortInUse(port))) {
    const suggestion = await findFreePortAfter(port);
    throw new CliError(
      portInUseMessage(
        port,
        `pnpm lesson demo ${id}${options.mine ? ' --mine' : ''} --port ${suggestion}`,
      ),
      ExitCode.environment,
    );
  }

  out.log(
    out.paint(
      'strong',
      `运行示例 ${id} ${title} · ${TARGET_LABELS[kind]}（${displayPath(ctx, targetDir)}）`,
    ),
  );

  let mock: MockLlmHandle | undefined;
  if (location.meta.demo.needsMockLlm === true) {
    mock = await startMockLlm(ctx.repoRoot, ctx.env);
    for (const note of mock.notes) out.log(note);
  }

  let bytecodeDir: string | undefined;
  try {
    if (location.meta.language === 'python') {
      bytecodeDir = mkdtempSync(join(tmpdir(), 'lesson-demo-'));
    }
    const values = {
      lesson: location.lessonDir,
      target: targetDir,
      tests: location.testsDir,
      port,
    };
    const [cwd = targetDir] = fillPlaceholders([location.meta.demo.cwd ?? '{target}'], values);
    const command = fillPlaceholders(location.meta.demo.command, values);
    // 没有页面的服务（如 2.19 的 API）由 lesson.json 写明怎么访问，而不是让人打开一个 404 的根路径
    const hint = location.meta.demo.hint;
    if (hint !== undefined) out.log(hint.replaceAll('{port}', String(port ?? '')));
    else if (port !== undefined) out.log(`打开 http://localhost:${port}/ 查看效果。`);
    out.log(out.paint('muted', '按 Ctrl+C 结束示例。'));
    out.log();

    const child = spawnManaged(command, {
      cwd,
      env: {
        ...ctx.env,
        ...mock?.env,
        ...(bytecodeDir === undefined ? {} : isolatedPythonBytecode(bytecodeDir)),
        LESSON_TARGET: targetDir,
        ...(port === undefined ? {} : { PORT: String(port) }),
      },
      output: 'inherit',
    });
    const exit = await child.exited;
    await child.kill();
    if (isInterrupted()) return ExitCode.interrupted;

    if (exit.error !== undefined) {
      throw new CliError(
        `无法启动示例命令「${command[0]}」：${exit.error.message}`,
        ExitCode.environment,
      );
    }
    if (exit.code === 0) return ExitCode.ok;
    out.log();
    out.log(out.paint('failure', `示例异常退出（退出码 ${exit.code ?? exit.signal}）。`));
    return ExitCode.failed;
  } finally {
    try {
      await mock?.stop();
    } finally {
      if (bytecodeDir !== undefined) rmSync(bytecodeDir, { recursive: true, force: true });
    }
  }
}
