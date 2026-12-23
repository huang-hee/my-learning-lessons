import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CliContext } from '../context.ts';
import { ExitCode, type ExitCodeValue } from '../exit-codes.ts';
import { SPECS, type ServiceDetection } from '@mll/lesson-kit/services';
import { readLessonJson, SERVICES, type Service, type Tool } from '../lesson-json.ts';
import { lessonDirOf, locateLesson, publishedLessons } from '../lessons.ts';
import { formatToolChecks } from '../toolchain.ts';
import {
  describeDetection,
  detectServices,
  displayPath,
  lessonDependenciesReplaced,
  pythonProjectOf,
  runToolChecks,
  toolsFor,
  workspaceDependencies,
  workspaceDependenciesProblem,
} from './shared.ts';

/** 课程总表里所有已经有 lesson.json 的课（不论是否上线），各自声明要用哪些服务，按总表顺序 */
function servicesUsedBy(ctx: CliContext): Map<Service, string[]> {
  const usedBy = new Map<Service, string[]>();
  for (const lesson of ctx.curriculum.lessons) {
    const file = join(lessonDirOf(ctx.repoRoot, lesson), 'lesson.json');
    if (!existsSync(file)) continue;
    const result = readLessonJson(file);
    if (!result.ok) continue;
    for (const service of result.lesson.services ?? []) {
      usedBy.set(service, [...(usedBy.get(service) ?? []), lesson.id]);
    }
  }
  return usedBy;
}

function warningLines(ctx: CliContext, detection: ServiceDetection): string[] {
  return (detection.warning ?? '')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => ctx.out.paint('warning', `    ${line}`));
}

/** 单节课：缺服务算失败，并给出完整的解决办法 */
function formatLessonServices(ctx: CliContext, detections: readonly ServiceDetection[]): string[] {
  return detections.flatMap((detection) =>
    detection.ok
      ? [`  ✓ ${describeDetection(detection)}`, ...warningLines(ctx, detection)]
      : [
          `  ✗ ${SPECS[detection.kind].label}：还没有可用的`,
          ...(detection.message ?? '').split('\n').map((line) => `    ${line}`.trimEnd()),
        ],
  );
}

/**
 * 检查工具链。写了编号只查这节课需要的；没写就查所有已上线课程用到的，
 * 并标出每个工具是哪些课程要用，缺了某门语言的工具不影响其他课程。
 */
export async function doctor(ctx: CliContext, input: string | undefined): Promise<ExitCodeValue> {
  const { out } = ctx;

  if (input !== undefined) {
    const location = locateLesson(ctx.repoRoot, ctx.curriculum, input);
    out.log(`环境检查：${location.lesson.id} ${location.lesson.title}`);
    const checks = runToolChecks(ctx, toolsFor(location.meta.toolchain), pythonProjectOf(location));
    for (const line of formatToolChecks(checks)) out.log(line);

    const notes: string[] = [];
    if (location.meta.language === 'typescript') {
      const modules = join(location.lessonDir, 'node_modules');
      notes.push(
        !existsSync(modules)
          ? `  ✗ 课程依赖没有安装：在仓库根目录运行 pnpm install`
          : lessonDependenciesReplaced(modules)
            ? `  ✗ 课程依赖被换掉了：在仓库根目录运行 pnpm install --force`
            : `  ✓ 课程依赖已安装（${displayPath(ctx, modules)}）`,
      );
      // 练习目录这一头：已经 start 过才查
      const problem = workspaceDependenciesProblem(ctx, location);
      if (problem.length > 0) {
        notes.push(`  ✗ ${problem[0] ?? ''}`, ...problem.slice(1).map((line) => `    ${line}`));
      } else if (workspaceDependencies(location) === 'linked') {
        const link = displayPath(ctx, join(location.workspaceDir, 'node_modules'));
        notes.push(`  ✓ 练习目录的依赖链接到课程目录（${link}）`);
      }
    }
    for (const line of notes) out.log(line);
    const services = await detectServices(ctx, location.meta.services ?? []);
    for (const line of formatLessonServices(ctx, services)) out.log(line);

    const ok =
      checks.every((check) => check.ok) &&
      notes.every((line) => !line.includes('✗')) &&
      services.every((detection) => detection.ok);
    out.log();
    out.log(
      ok
        ? out.paint('success', '环境没有问题。')
        : out.paint('failure', '按上面的提示补齐后再试。'),
    );
    return ok ? ExitCode.ok : ExitCode.environment;
  }

  const usedBy = new Map<Tool, string[]>();
  const broken: string[] = [];
  let pythonProject: string | undefined;
  for (const lesson of publishedLessons(ctx.curriculum)) {
    const dir = lessonDirOf(ctx.repoRoot, lesson);
    const result = readLessonJson(join(dir, 'lesson.json'));
    if (!result.ok) {
      // 不能静默跳过：这节课用到的工具就查不到了
      broken.push(`  ✗ ${lesson.id} 的 lesson.json 读不了：${result.issues[0]?.message ?? ''}`);
      continue;
    }
    if (result.lesson.language === 'python') pythonProject ??= dir;
    for (const tool of result.lesson.toolchain)
      usedBy.set(tool, [...(usedBy.get(tool) ?? []), lesson.id]);
  }

  out.log('环境检查：所有已上线课程用到的工具');
  const checks = runToolChecks(ctx, toolsFor([...usedBy.keys()]), pythonProject);
  formatToolChecks(checks).forEach((line, index) => {
    const tool = checks[index]!.tool;
    // 课程命令本身就靠 Node 和 pnpm 运行，所有课程都要用
    const lessons = tool === 'node' || tool === 'pnpm' ? undefined : usedBy.get(tool);
    out.log(
      lessons === undefined ? `${line}（所有课程）` : `${line}（${lessons.join('、')} 要用）`,
    );
  });

  for (const line of broken) out.log(line);

  // 数据库和 Redis 只有部分课程要用：没有时只提醒到哪一节才需要，不算失败
  const serviceUsers = servicesUsedBy(ctx);
  const detections = await detectServices(ctx, SERVICES);
  for (const detection of detections) {
    const lessons = serviceUsers.get(detection.kind) ?? [];
    const users = lessons.length === 0 ? '还没有课程用到' : `${lessons.join('、')} 要用`;
    if (detection.ok) {
      out.log(`  ✓ ${describeDetection(detection)}（${users}）`);
      for (const line of warningLines(ctx, detection)) out.log(line);
      continue;
    }
    const label = SPECS[detection.kind].label;
    if (detection.sharedMemory !== undefined) {
      out.log(out.paint('warning', `  - ${label}：装了，但现在起不来（${users}）`));
      for (const line of detection.sharedMemory.split('\n')) {
        out.log(out.paint('warning', `    ${line}`));
      }
      continue;
    }
    const when =
      lessons.length === 0
        ? users
        : `${users}，学到 ${lessons[0]} 之前准备好即可；pnpm lesson doctor ${lessons[0]} 会列出找过的地方和安装办法`;
    out.log(out.paint('warning', `  - ${label}：还没有可用的（${when}）`));
    // 设置了环境变量却用不了，是配置写错了，单独指出来
    const envProblem = detection.attempts.find(
      (attempt) => attempt.source === 'env' && attempt.outcome !== '没有设置',
    );
    if (envProblem !== undefined) {
      out.log(
        out.paint('warning', `    ${envProblem.where} 设置了，但用不了：${envProblem.outcome}`),
      );
    }
  }

  const missing = checks.filter((check) => !check.ok);
  out.log();
  if (missing.length === 0 && broken.length === 0) {
    out.log(out.paint('success', '环境没有问题。'));
    return ExitCode.ok;
  }
  out.log(out.paint('warning', '缺少的工具只影响用到它的课程，其余课程可以照常学习。'));
  return ExitCode.environment;
}
