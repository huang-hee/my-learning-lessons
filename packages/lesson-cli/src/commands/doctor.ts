import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CliContext } from '../context.ts';
import { ExitCode, type ExitCodeValue } from '../exit-codes.ts';
import { readLessonJson, type Tool } from '../lesson-json.ts';
import { lessonDirOf, locateLesson, publishedLessons } from '../lessons.ts';
import { formatToolChecks } from '../toolchain.ts';
import { displayPath, pythonProjectOf, runToolChecks, toolsFor } from './shared.ts';

/**
 * 检查工具链。写了编号只查这节课需要的；没写就查所有已上线课程用到的，
 * 并标出每个工具是哪些课程要用，缺了某门语言的工具不影响其他课程。
 */
export function doctor(ctx: CliContext, input: string | undefined): ExitCodeValue {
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
        existsSync(modules)
          ? `  ✓ 课程依赖已安装（${displayPath(ctx, modules)}）`
          : `  ✗ 课程依赖没有安装：在仓库根目录运行 pnpm install`,
      );
    }
    for (const line of notes) out.log(line);

    const ok = checks.every((check) => check.ok) && notes.every((line) => !line.includes('✗'));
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

  const missing = checks.filter((check) => !check.ok);
  out.log();
  if (missing.length === 0 && broken.length === 0) {
    out.log(out.paint('success', '环境没有问题。'));
    return ExitCode.ok;
  }
  out.log(out.paint('warning', '缺少的工具只影响用到它的课程，其余课程可以照常学习。'));
  return ExitCode.environment;
}
