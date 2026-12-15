import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** 阶段目录名：主线阶段 stage-<编号>，补课组 remedial。site/docs 下其他目录（如 public）不是课文。 */
const STAGE_DIR = /^(?:stage-\d+|remedial)$/;

export const LESSONS_DIR = 'lessons';
export const DOCS_DIR = 'site/docs';
export const TEXT_FILES = ['index.mdx', 'index.md'] as const;

export interface LessonDir {
  stageSlug: string;
  slug: string;
  /** 相对仓库根，用 / 分隔，用于报错位置 */
  path: string;
  absolute: string;
}

export interface LessonText extends LessonDir {
  /** 课文文件相对仓库根的路径 */
  file: string;
  fileAbsolute: string;
}

function subdirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
}

/** 列出 <root>/<阶段目录>/<课程目录>/；root 不存在时返回 undefined，以便区分「没有内容」和「内容为空」。 */
function listLessonDirs(repoRoot: string, root: string): LessonDir[] | undefined {
  const absoluteRoot = join(repoRoot, root);
  if (!existsSync(absoluteRoot)) return undefined;
  return subdirectories(absoluteRoot)
    .filter((stageSlug) => STAGE_DIR.test(stageSlug))
    .flatMap((stageSlug) =>
      subdirectories(join(absoluteRoot, stageSlug))
        .filter((slug) => slug !== 'node_modules')
        .map((slug) => ({
          stageSlug,
          slug,
          path: `${root}/${stageSlug}/${slug}`,
          absolute: join(absoluteRoot, stageSlug, slug),
        })),
    );
}

/** lessons/ 下的课程目录；lessons/ 不存在时返回 undefined。 */
export function listCodeDirs(repoRoot: string): LessonDir[] | undefined {
  return listLessonDirs(repoRoot, LESSONS_DIR);
}

/** lessons/ 下不是阶段目录名的子目录，用来报「放错了位置」。 */
export function strayStageDirs(repoRoot: string): string[] {
  return subdirectories(join(repoRoot, LESSONS_DIR)).filter((name) => !STAGE_DIR.test(name));
}

/** site/docs/<阶段>/<课程>/ 下带 index.mdx 或 index.md 的课文；site/docs 不存在时返回 undefined。 */
export function listTexts(repoRoot: string): LessonText[] | undefined {
  const dirs = listLessonDirs(repoRoot, DOCS_DIR);
  if (dirs === undefined) return undefined;
  return dirs.flatMap((dir) => {
    const name = TEXT_FILES.find((file) => existsSync(join(dir.absolute, file)));
    return name === undefined
      ? []
      : [{ ...dir, file: `${dir.path}/${name}`, fileAbsolute: join(dir.absolute, name) }];
  });
}
