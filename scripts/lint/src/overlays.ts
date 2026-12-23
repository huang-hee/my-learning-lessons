import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { basename, dirname, join, posix, relative } from 'node:path';
import { claimTempDir, releaseTempDir } from '../../../packages/lesson-cli/src/temp-dir.ts';
import { CORRECT_DIR, readCorrectCases } from '../../check-lessons/src/correct-cases.ts';
import { SKIPPED_NAMES } from '../../check-lessons/src/variants.ts';
import { applyChanges, WRONG_DIR, type WrongEdit } from '../../check-lessons/src/wrong-cases.ts';
import { TSCONFIG_BUDGET, type Batch } from './batches.ts';

/**
 * 其他正确写法（correct/<目录>/）是叠加在参考答案上的替换文件：在原位置不属于任何 tsconfig，
 * 相对导入也找不到模块，所以 eslint.config.js 忽略了它们。这里和判题一样把它们叠到参考答案上再查：
 * 在临时目录里按仓库的目录结构放一份课程，solution/ 换成叠加后的内容，规则和类型信息都与参考答案相同。
 */
export interface Overlay {
  /** 课程目录，相对仓库根 */
  lesson: string;
  /** correct/ 下的目录名 */
  variant: string;
  /** 同一份写法里对参考答案其他文件的改动 */
  edits: WrongEdit[];
  /** 这份写法里要检查的文件，相对仓库根 */
  files: string[];
}

export const SOLUTION_DIR = 'solution';
/** ESLint 的配置和它读取的文件；依赖用链接指回仓库 */
const ROOT_FILES = ['eslint.config.js', '.gitignore', 'package.json', 'tsconfig.base.json'];

/**
 * 从要检查的文件里挑出其他正确写法。没有被 cases.json 用到的目录、参考答案不在课程目录里的课叠加不了，
 * 留在 rest 里，由漏检核对报出来。
 */
export function findOverlays(
  repoRoot: string,
  files: readonly string[],
): { overlays: Overlay[]; rest: string[] } {
  const byLesson = new Map<string, Overlay[]>();
  const rest: string[] = [];
  for (const file of files) {
    const [top, stage, slug, dir] = file.split('/');
    if (top !== 'lessons' || dir !== CORRECT_DIR) {
      rest.push(file);
      continue;
    }
    const lesson = `${top}/${stage}/${slug}`;
    let candidates = byLesson.get(lesson);
    if (candidates === undefined) {
      candidates = overlaysOf(repoRoot, lesson);
      byLesson.set(lesson, candidates);
    }
    const overlay = candidates.find((item) => file.startsWith(`${sourceDir(item)}/`));
    if (overlay === undefined) rest.push(file);
    else overlay.files.push(file);
  }
  const overlays = [...byLesson.values()].flat().filter((overlay) => overlay.files.length > 0);
  return { overlays, rest };
}

function overlaysOf(repoRoot: string, lesson: string): Overlay[] {
  if (!existsSync(join(repoRoot, lesson, SOLUTION_DIR))) return [];
  const cases = readCorrectCases(join(repoRoot, lesson))?.cases ?? [];
  return cases.flatMap(({ files, edits }) =>
    files === undefined
      ? []
      : [{ lesson, variant: posix.join(files, '.').replace(/\/$/, ''), edits, files: [] }],
  );
}

const sourceDir = (overlay: Overlay): string =>
  `${overlay.lesson}/${CORRECT_DIR}/${overlay.variant}`;

/** 叠加后的位置：correct/<目录>/src/a.ts 对应 solution/src/a.ts */
function overlaidPath(overlay: Overlay, file: string): string {
  return `${overlay.lesson}/${SOLUTION_DIR}/${file.slice(sourceDir(overlay).length + 1)}`;
}

/**
 * 每份写法要建一个 TypeScript 程序，一批最多 budget 份。
 * 同一节课的几份写法叠加后路径相同，不能放进同一批。
 */
export function planOverlayBatches(
  overlays: readonly Overlay[],
  budget = TSCONFIG_BUDGET,
): Batch[] {
  const groups: Overlay[][] = [];
  for (const overlay of overlays) {
    const group = groups.find(
      (members) =>
        members.length < budget && members.every((member) => member.lesson !== overlay.lesson),
    );
    if (group === undefined) groups.push([overlay]);
    else group.push(overlay);
  }
  return groups.map((group) => ({
    name: `其他正确写法（${group.map((item) => `${basename(item.lesson)}/${item.variant}`).join('、')}）`,
    targets: group.flatMap((item) => item.files.map((file) => overlaidPath(item, file))),
    files: group.flatMap((item) => item.files),
    overlays: group,
  }));
}

export interface OverlayTree {
  /** 临时目录，结构与仓库根相同；ESLint 在这里运行 */
  root: string;
  /** 临时目录里的路径（相对 root）换回仓库里的路径 */
  toSource: (path: string) => string;
  /** 把 --fix 改过的文件写回仓库 */
  writeBack: () => void;
  dispose: () => void;
}

export function createOverlayTree(repoRoot: string, overlays: readonly Overlay[]): OverlayTree {
  const root = claimTempDir('mll-variant-');
  try {
    for (const file of ROOT_FILES) copyFileSync(join(repoRoot, file), join(root, file));
    linkModules(repoRoot, root);
    for (const overlay of overlays) {
      copyLesson(join(repoRoot, overlay.lesson), join(root, overlay.lesson));
      const own = new Set(overlay.files.map((file) => overlaidPath(overlay, file)));
      applyChanges(
        join(root, overlay.lesson, SOLUTION_DIR),
        join(repoRoot, overlay.lesson, CORRECT_DIR),
        {
          files: overlay.variant,
          // 要检查的文件保持仓库里的原样，报出的行号才对得上，--fix 也才能写回
          edits: overlay.edits.filter(
            ({ file }) => !own.has(posix.normalize(`${overlay.lesson}/${SOLUTION_DIR}/${file}`)),
          ),
        },
      );
    }
  } catch (error) {
    releaseTempDir(root);
    throw error;
  }
  const sources = new Map(
    overlays.flatMap((overlay) =>
      overlay.files.map((file): [string, string] => [overlaidPath(overlay, file), file]),
    ),
  );
  return {
    root,
    toSource: (path) => sources.get(path) ?? path,
    writeBack: () => {
      for (const [path, source] of sources) {
        const fixed = readFileSync(join(root, path));
        if (!fixed.equals(readFileSync(join(repoRoot, source)))) {
          copyFileSync(join(root, path), join(repoRoot, source));
        }
      }
    },
    dispose: () => releaseTempDir(root),
  };
}

function copyLesson(from: string, to: string): void {
  const skipped = new Set([CORRECT_DIR, WRONG_DIR]);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) =>
      source === from ||
      (!SKIPPED_NAMES.has(basename(source)) && !skipped.has(relative(from, source))),
  });
  linkModules(from, to);
  // 参考答案自己带依赖的课
  linkModules(join(from, SOLUTION_DIR), join(to, SOLUTION_DIR));
}

function linkModules(from: string, to: string): void {
  const modules = join(from, 'node_modules');
  if (existsSync(modules)) symlinkSync(modules, join(to, 'node_modules'), 'junction');
}
