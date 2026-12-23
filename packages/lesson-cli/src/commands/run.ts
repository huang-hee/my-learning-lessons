import { existsSync } from 'node:fs';
import type { CliContext } from '../context.ts';
import { CliError, ExitCode, type ExitCodeValue } from '../exit-codes.ts';
import { MissingBinError } from '../command.ts';
import { startLessonCommand } from '../lesson-command.ts';
import { DEFAULT_TEST_TIMEOUT_MS, judge, judgeExitCode, printJudgeOutcome } from '../judge.ts';
import { locateLesson, type LessonLocation } from '../lessons.ts';
import { startMockLlm, type MockLlmHandle } from '../mock-llm.ts';
import { findFreePortAfter, isPortInUse, portInUseMessage } from '../ports.ts';
import { isInterrupted } from '../process.ts';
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
  out.log(out.paint('muted', waitingText(location.meta.test.timeoutMs)));
  out.log();

  const outcome = await judge(location, {
    targetDir,
    env: ctx.env,
    onNotice: (text) => out.log(out.paint('muted', text)),
  });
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

/** 限时放宽过的课，判题要编译或启动服务，写明最多等多久 */
export function waitingText(timeoutMs = DEFAULT_TEST_TIMEOUT_MS): string {
  return timeoutMs <= DEFAULT_TEST_TIMEOUT_MS
    ? '正在判题，通常不到 1 分钟……'
    : `正在判题，这节课要久一些，最多等 ${Math.ceil(timeoutMs / 60_000)} 分钟……`;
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

  let running: ReturnType<typeof startLessonCommand> | undefined;
  try {
    // 没有页面的服务（如 2.19 的 API）由 lesson.json 写明怎么访问，而不是让人打开一个 404 的根路径
    const hint = location.meta.demo.hint;
    if (hint !== undefined) out.log(hint.replaceAll('{port}', String(port ?? '')));
    else if (port !== undefined) out.log(`打开 http://localhost:${port}/ 查看效果。`);
    out.log(out.paint('muted', '按 Ctrl+C 结束示例。'));
    out.log();

    running = startLessonCommand(location, location.meta.demo, {
      targetDir,
      env: { ...ctx.env, ...mock?.env },
      ...(port === undefined ? {} : { port }),
      output: 'inherit',
    });
    const exit = await running.child.exited;
    if (isInterrupted()) return ExitCode.interrupted;

    if (exit.error !== undefined) {
      throw new CliError(
        `无法启动示例命令「${location.meta.demo.command[0]}」：${exit.error.message}`,
        ExitCode.environment,
      );
    }
    if (exit.code === 0) return ExitCode.ok;
    out.log();
    out.log(out.paint('failure', `示例异常退出（退出码 ${exit.code ?? exit.signal}）。`));
    return ExitCode.failed;
  } catch (error) {
    if (error instanceof MissingBinError) throw new CliError(error.message, ExitCode.environment);
    throw error;
  } finally {
    await running?.stop();
    await mock?.stop();
  }
}
