import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  detectService,
  pullServiceImage,
  SPECS,
  type ServiceDetection,
} from '@mll/lesson-kit/services';
import { requiredNodeVersion, type CliContext } from '../context.ts';
import { CliError, ExitCode } from '../exit-codes.ts';
import type { Service, Tool } from '../lesson-json.ts';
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

/** 这节课要用的服务（PostgreSQL、Redis）各自会用哪种来源；不真的启动服务 */
export function detectServices(
  ctx: CliContext,
  services: readonly Service[],
): Promise<ServiceDetection[]> {
  return Promise.all(services.map((kind) => detectService(kind, { env: ctx.env })));
}

const SOURCE_NAMES = { env: '环境变量', local: '本机安装', docker: 'Docker 临时容器' } as const;

/** 一行说明：用哪种来源、什么版本，如「PostgreSQL 18.6（本机安装：/opt/homebrew/bin）」 */
export function describeDetection(detection: ServiceDetection): string {
  const spec = SPECS[detection.kind];
  if (!detection.ok || detection.source === undefined) return `${spec.label}：还没有可用的`;
  const where =
    detection.source === 'env'
      ? `${SOURCE_NAMES.env} ${spec.envVar}：${detection.detail ?? ''}`
      : `${SOURCE_NAMES[detection.source]}：${detection.detail ?? ''}`;
  // Docker 来源的版本是镜像标签，已经写在 detail 里
  const version = detection.source === 'docker' ? '' : ` ${detection.version ?? ''}`;
  const note = detection.note === undefined ? '' : `；${detection.note}`;
  return `${spec.label}${version}（${where}${note}）`;
}

/** 缺服务时的完整说明：每个缺的服务写清找过哪里、三种办法 */
export function missingServicesMessage(
  location: LessonLocation,
  missing: readonly ServiceDetection[],
): string {
  const labels = missing.map((detection) => SPECS[detection.kind].label).join('、');
  return [
    `${location.lesson.id} ${location.lesson.title} 的判题和示例要用 ${labels}，现在还没有可用的。`,
    ...missing.map((detection) => `\n${detection.message ?? ''}`),
  ].join('\n');
}

/** 判题和示例之前检查：缺服务时先说明，而不是等判题跑到一半才报连不上 */
export async function ensureServices(ctx: CliContext, location: LessonLocation): Promise<void> {
  const services = location.meta.services ?? [];
  if (services.length === 0) return;
  const detections = await detectServices(ctx, services);
  const missing = detections.filter((detection) => !detection.ok);
  if (missing.length > 0) {
    throw new CliError(missingServicesMessage(location, missing), ExitCode.environment);
  }
  // 要用 Docker、镜像还没下载：在判题、示例开始之前下载，下载时间不算进判题的限时
  for (const detection of detections.filter((item) => item.imageMissing === true)) {
    try {
      await pullServiceImage(detection.kind, {
        env: ctx.env,
        note: (text) => ctx.out.log(ctx.out.paint('muted', text)),
      });
    } catch (error) {
      throw new CliError(
        error instanceof Error ? error.message : String(error),
        ExitCode.environment,
      );
    }
  }
}
