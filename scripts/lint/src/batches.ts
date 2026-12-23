import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Overlay } from './overlays.ts';

/**
 * 把要检查的文件分成若干批，每批交给一个独立的 ESLint 进程。
 * 带类型信息的检查要为每个 tsconfig 建一个 TypeScript 程序，内存跟着 tsconfig 的数量涨；
 * 分批后每批跑完就释放，同时跑的批数有上限，峰值内存只取决于最大的那一批，不随课程数上涨。
 */

/** ESLint 会检查的扩展名（与 eslint.config.js 覆盖的范围一致） */
export const LINT_EXTENSIONS = /\.(?:[cm]?[jt]sx?)$/;

/**
 * 一批课程最多带几份 tsconfig。内存主要花在每份 tsconfig 对应的 TypeScript 程序上
 * （React 课一份约 250 MB，要带 DOM、React、Vite 的类型），所以按 tsconfig 的份数而不是课程的节数分批：
 * 只有一份 tsconfig 的 Node 课几节一批，省下进程启动的时间；React 课通常一节一批。
 */
export const TSCONFIG_BUDGET = 4;

export interface Batch {
  /** 给人看的名字，如 lessons/stage-1（1-1 等 4 节） */
  name: string;
  /** 交给 ESLint 的路径（目录或文件），相对仓库根 */
  targets: string[];
  /** 这一批应当检查到的文件，相对仓库根；用来发现漏检 */
  files: string[];
  /** 其他正确写法要叠到参考答案上再查，targets 是叠加后的路径；见 overlays.ts */
  overlays?: Overlay[];
}

const TSCONFIG = /(?:^|\/)tsconfig[^/]*\.json$/;

export interface RepoFiles {
  /** ESLint 要检查的文件 */
  lint: string[];
  /** 各份 tsconfig，用来估计每节课的分量 */
  tsconfigs: string[];
}

/** 会进仓库的文件（.gitignore 忽略的本来就不检查），分出要检查的和 tsconfig */
export function listRepoFiles(repoRoot: string): RepoFiles {
  const result = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  // 不在 git 仓库里（如作者拿到的工作副本没有 .git）时，退回到遍历目录
  const all =
    result.error === undefined && result.status === 0
      ? result.stdout.split('\0').filter((file) => file !== '')
      : walkRepository(repoRoot);
  return {
    lint: all.filter((file) => LINT_EXTENSIONS.test(file)).sort(),
    tsconfigs: all.filter((file) => TSCONFIG.test(file)),
  };
}

/**
 * 遍历目录列出文件，跳过 .gitignore 里列出的目录（node_modules、doc_build、.venv、workspace 等）和 .git。
 * 只认 .gitignore 里不带通配符的目录写法：不带 / 的按名字在任何层级跳过，带 / 的按相对仓库根的路径跳过；
 * 带通配符的规则都是针对文件的（*.db、*.log），不影响要检查的 .ts、.js 文件。
 */
export function walkRepository(repoRoot: string): string[] {
  const { names, paths } = ignoredDirectories(repoRoot);
  const files: string[] = [];
  const visit = (dir: string, prefix: string) => {
    for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === '.git' || names.has(entry.name) || paths.has(path)) continue;
        visit(path, `${path}/`);
      } else if (entry.isFile()) {
        files.push(path);
      }
    }
  };
  visit('', '');
  return files;
}

export function ignoredDirectories(repoRoot: string): { names: Set<string>; paths: Set<string> } {
  const names = new Set<string>();
  const paths = new Set<string>();
  const file = join(repoRoot, '.gitignore');
  if (!existsSync(file)) return { names, paths };
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('!') || /[*?[\]]/.test(line))
      continue;
    const path = line.replace(/^\/+|\/+$/g, '');
    if (path.includes('/') || line.startsWith('/')) paths.add(path);
    else names.add(path);
  }
  return { names, paths };
}

/** 只保留落在指定路径下的文件；不给路径时全部保留 */
export function filterByPaths(files: readonly string[], paths: readonly string[]): string[] {
  if (paths.length === 0) return [...files];
  const prefixes = paths.map((path) => path.replace(/\\/g, '/').replace(/^\.\/|\/+$/g, ''));
  return files.filter((file) =>
    prefixes.some(
      (prefix) =>
        prefix === '' || prefix === '.' || file === prefix || file.startsWith(`${prefix}/`),
    ),
  );
}

/**
 * 按文件的位置分批：
 * - lessons/<阶段>/<课程>/ 每节课一个单元，同一阶段相邻的课程凑成一批，一批的 tsconfig 不超过 budget 份
 *   （一节课自己就超过时单独一批）；
 * - 其余按第一级目录各成一批（site、packages、scripts、projects 等），新出现的目录自动成批；
 * - 根目录下的文件一批。
 * 每个文件恰好属于一批，所以不会漏，也不会重复检查。
 */
export function planBatches(
  files: readonly string[],
  tsconfigs: readonly string[] = [],
  budget = TSCONFIG_BUDGET,
): Batch[] {
  const lessonUnits = new Map<string, string[]>();
  const topLevel = new Map<string, string[]>();
  const rootFiles: string[] = [];
  for (const file of files) {
    const parts = file.split('/');
    if (parts.length === 1) rootFiles.push(file);
    else if (parts[0] === 'lessons' && parts.length >= 4) {
      const unit = parts.slice(0, 3).join('/');
      lessonUnits.set(unit, [...(lessonUnits.get(unit) ?? []), file]);
    } else {
      // lessons/ 下不属于任何一节课的文件（如 lessons/<阶段>/ 直接放的）按所在目录成批
      const key = parts[0] === 'lessons' ? parts.slice(0, parts.length - 1).join('/') : parts[0]!;
      topLevel.set(key, [...(topLevel.get(key) ?? []), file]);
    }
  }

  const batches: Batch[] = [];
  if (rootFiles.length > 0) batches.push({ name: '根目录', targets: rootFiles, files: rootFiles });
  for (const [dir, members] of [...topLevel].sort(([a], [b]) => a.localeCompare(b))) {
    // lessons/ 下的散落文件逐个交给 ESLint，免得把整个阶段目录（连同其中的课程）拉进这一批
    // （包括直接放在 lessons/ 根下的文件：交目录就会把所有课程再检查一遍，--fix 时还会和课程那一批同时写文件）
    const targets = dir === 'lessons' || dir.startsWith('lessons/') ? members : [dir];
    batches.push({ name: dir, targets, files: members });
  }
  const byStage = new Map<string, string[]>();
  for (const unit of [...lessonUnits.keys()].sort()) {
    const stage = unit.split('/').slice(0, 2).join('/');
    byStage.set(stage, [...(byStage.get(stage) ?? []), unit]);
  }
  const weight = (unit: string) =>
    Math.max(1, tsconfigs.filter((file) => file.startsWith(`${unit}/`)).length);
  for (const [stage, units] of byStage) {
    let group: string[] = [];
    let used = 0;
    const flush = () => {
      if (group.length === 0) return;
      const names = group.map((unit) => unit.split('/')[2]!);
      batches.push({
        name: `${stage}（${names.join('、')}）`,
        targets: group,
        files: group.flatMap((unit) => lessonUnits.get(unit) ?? []),
      });
      group = [];
      used = 0;
    };
    for (const unit of units) {
      const cost = weight(unit);
      if (group.length > 0 && used + cost > budget) flush();
      group.push(unit);
      used += cost;
    }
    flush();
  }
  return batches;
}
