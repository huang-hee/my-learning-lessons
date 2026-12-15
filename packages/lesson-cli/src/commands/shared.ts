import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { requiredNodeVersion, type CliContext } from '../context.ts';
import { CliError, ExitCode } from '../exit-codes.ts';
import type { Tool } from '../lesson-json.ts';
import type { LessonLocation } from '../lessons.ts';
import { checkTool, formatToolChecks, type ToolCheck } from '../toolchain.ts';

/** 所有命令都要 Node 和 pnpm（命令本身就是用它们运行的），再加上课程自己的工具链。 */
export function toolsFor(toolchain: readonly Tool[]): Tool[] {
  return [...new Set<Tool>(['node', 'pnpm', ...toolchain])];
}

/** pythonProject：Python 课程目录，Python 的版本要求从它的 pyproject.toml 读。 */
export function runToolChecks(
  ctx: CliContext,
  tools: readonly Tool[],
  pythonProject?: string,
): ToolCheck[] {
  const nodeVersion = requiredNodeVersion(ctx.repoRoot);
  return tools.map((tool) =>
    checkTool(tool, {
      minVersions: nodeVersion === undefined ? {} : { node: nodeVersion },
      ...(pythonProject === undefined ? {} : { pythonProject }),
    }),
  );
}

export function pythonProjectOf(location: LessonLocation): string | undefined {
  return location.meta.language === 'python' ? location.lessonDir : undefined;
}

/** 示例和判题前检查工具链：缺什么、去哪装，一次说全；不影响其他语言的课程。 */
export function ensureToolchain(ctx: CliContext, location: LessonLocation): void {
  const checks = runToolChecks(ctx, toolsFor(location.meta.toolchain), pythonProjectOf(location));
  const missing = checks.filter((check) => !check.ok);
  if (missing.length === 0) return;
  throw new CliError(
    [
      `${location.lesson.id} ${location.lesson.title} 需要的工具不全：`,
      ...formatToolChecks(missing),
      '装好后重新运行；也可以用 pnpm lesson doctor 检查全部工具。',
    ].join('\n'),
    ExitCode.environment,
  );
}

/** TypeScript 课的依赖装在课程目录，没装时给出明确的下一步，而不是让测试工具报一堆找不到模块。 */
export function ensureLessonDependencies(ctx: CliContext, location: LessonLocation): void {
  if (location.meta.language !== 'typescript') return;
  const modules = join(location.lessonDir, 'node_modules');
  if (existsSync(join(location.lessonDir, 'package.json')) && !existsSync(modules)) {
    throw new CliError(
      `课程依赖还没有安装（${displayPath(ctx, modules)} 不存在）。先在仓库根目录运行 pnpm install。`,
      ExitCode.environment,
    );
  }
}

export function ensureDirectory(ctx: CliContext, dir: string, what: string): void {
  if (!existsSync(dir)) {
    throw new CliError(`${what}不存在：${displayPath(ctx, dir)}`, ExitCode.environment);
  }
}

export function displayPath(ctx: CliContext, path: string): string {
  return relative(ctx.repoRoot, path).split('\\').join('/');
}
