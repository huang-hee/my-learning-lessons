import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { spawnSync } from 'cross-spawn';
import type { LessonLocation } from './lessons.ts';

const isWindows = process.platform === 'win32';

/** 生成的 tsconfig 第一行带这个标记：带标记的可以重新生成，不带的是学习者或起始代码自己的，不碰。 */
export const GENERATED_MARKER = '// 由 pnpm lesson 生成';

/** 路径写进配置文件和说明时统一用 /，Windows 上的编辑器也认。 */
export function posixPath(path: string): string {
  return path.split('\\').join('/');
}

export function venvPython(lessonDir: string): string {
  return isWindows
    ? join(lessonDir, '.venv', 'Scripts', 'python.exe')
    : join(lessonDir, '.venv', 'bin', 'python');
}

/**
 * 让 workspace/<编号> 在编辑器里有正确的类型提示和依赖解析。
 * 依赖装在课程目录，workspace 只放源码，所以要把编辑器指向课程目录的依赖。
 * 可以重复执行：只补齐缺的、修正自己生成过的，学习者的文件和自己写的配置一律不动。
 * progress 用来输出耗时步骤的进度；返回要告诉学习者的说明，以及运行和判题要用的环境是否已经备好。
 */
export function prepareEditorEnv(
  location: LessonLocation,
  repoRoot: string,
  progress: (line: string) => void = () => {},
): EditorEnv {
  switch (location.meta.language) {
    case 'typescript':
      return { notes: prepareTypeScript(location, repoRoot), ready: true };
    case 'python':
      return preparePython(location, repoRoot, progress);
    default:
      return { notes: [], ready: true };
  }
}

export interface EditorEnv {
  notes: string[];
  /** false：课程的虚拟环境没装好（如断网），代码还不能运行和判题 */
  ready: boolean;
}

function lstatOrUndefined(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

/** 链接是否指向目标；失效的链接 realpath 会抛错，按不指向处理。 */
function pointsTo(link: string, target: string): boolean {
  try {
    return realpathSync(link) === realpathSync(target);
  } catch {
    return false;
  }
}

/**
 * 练习目录的 node_modules 现在是什么样：
 * linked 指向课程依赖；missing 不存在（npm install 会先删掉链接）；broken 失效的链接；
 * elsewhere 指向别处的有效链接；directory 真实的目录或文件（比如在练习目录里装了一份依赖）。
 */
export type WorkspaceModules = 'linked' | 'missing' | 'broken' | 'elsewhere' | 'directory';

export function workspaceModulesState(lessonModules: string, link: string): WorkspaceModules {
  const existing = lstatOrUndefined(link);
  if (existing === undefined) return 'missing';
  if (!existing.isSymbolicLink()) return 'directory';
  if (pointsTo(link, lessonModules)) return 'linked';
  return existsSync(link) ? 'elsewhere' : 'broken';
}

/**
 * 练习目录的 node_modules 不指向课程依赖时，说明原因和恢复办法；start 能自己补好的只说运行 start。
 * 学习者装进来的目录、自己建的链接不替他删，写清删什么、不删什么。
 */
export function workspaceModulesAdvice(
  state: Exclude<WorkspaceModules, 'linked'>,
  id: string,
  link: string,
): string[] {
  const noInstall = '课程要用的依赖都装在课程目录里，练习目录里不用运行 npm install。';
  switch (state) {
    case 'missing':
      return [
        `练习目录里指向课程依赖的链接不见了（${link}）：多半是在练习目录里运行过 npm install，它会先删掉这个链接。`,
        `运行 pnpm lesson start ${id} 重新建好链接，你写的代码不受影响。${noInstall}`,
      ];
    case 'broken':
      return [
        `练习目录里指向课程依赖的链接失效了（${link}）。`,
        `运行 pnpm lesson start ${id} 换成新的链接，你写的代码不受影响。`,
      ];
    case 'directory':
      return [
        `练习目录里有一份自己的 node_modules（${link}），没有链接到课程依赖：多半是在练习目录里运行过 npm install，依赖的版本可能和课程不一致。`,
        `删掉这个 node_modules 目录（里面只有装进来的依赖，你写的代码不在里面），再运行 pnpm lesson start ${id} 重新链接到课程依赖。${noInstall}`,
      ];
    case 'elsewhere':
      return [
        `练习目录的 node_modules 是一个指向别处的链接（${link}），没有链接到课程依赖。`,
        `只删掉这个链接本身（不要删它指向的目录），再运行 pnpm lesson start ${id} 重新链接到课程依赖。`,
      ];
  }
}

function linkNodeModules(
  lessonModules: string,
  link: string,
  workspaceDir: string,
  advice: (state: 'directory' | 'elsewhere') => string[],
): string[] {
  const state = workspaceModulesState(lessonModules, link);
  if (state === 'linked') return [];
  // 真实的目录或文件、学习者自己建的有效链接：不删、不替换，只说明怎么恢复
  if (state === 'directory')
    return [
      'workspace 里已经有 node_modules（不是链接），没有改成指向课程依赖的链接。',
      ...advice(state),
    ];
  if (state === 'elsewhere')
    return ['workspace 里的 node_modules 链接指向别处，没有改成指向课程依赖。', ...advice(state)];
  // 失效的链接：只删除链接本身，不递归，避免顺着链接删到别处的文件
  if (state === 'broken') unlinkSync(link);
  if (isWindows) {
    // 普通符号链接在 Windows 上需要管理员权限或开发者模式，junction 不需要，但只接受绝对路径
    symlinkSync(lessonModules, link, 'junction');
  } else {
    // 用相对路径：仓库整体移动后链接仍然有效。按真实路径计算：路径里有符号链接时
    // （如 macOS 的 /var → /private/var），系统是从链接所在的真实位置解析相对路径的
    symlinkSync(relative(realpathSync(workspaceDir), realpathSync(lessonModules)), link, 'dir');
  }
  return [];
}

function prepareTypeScript(
  { lessonDir, workspaceDir, starterDir, lesson }: LessonLocation,
  repoRoot: string,
): string[] {
  const notes: string[] = [];
  const lessonModules = join(lessonDir, 'node_modules');
  if (existsSync(lessonModules)) {
    const link = join(workspaceDir, 'node_modules');
    // 第一行说明的是现状，start 自己的提示已经说了，这里只补恢复办法
    const advice = (state: 'directory' | 'elsewhere') => [
      `  ${workspaceModulesAdvice(state, lesson.id, posixPath(relative(repoRoot, link))).at(-1) ?? ''}`,
    ];
    notes.push(...linkNodeModules(lessonModules, link, workspaceDir, advice));
  } else {
    notes.push(
      `课程依赖还没有安装（${posixPath(relative(repoRoot, lessonModules))} 不存在）：先在仓库根目录运行 pnpm install，再运行一次 pnpm lesson start 补齐编辑器环境。`,
    );
  }

  const lessonTsconfig = join(lessonDir, 'tsconfig.json');
  const workspaceTsconfig = join(workspaceDir, 'tsconfig.json');
  if (!existsSync(lessonTsconfig)) return notes;
  const config = [
    `${GENERATED_MARKER}：沿用课程目录的编译设置，编辑器在这里也能得到正确的类型提示`,
    JSON.stringify(
      {
        extends: posixPath(relative(workspaceDir, lessonTsconfig)),
        include: ['**/*'],
        exclude: ['node_modules'],
      },
      null,
      2,
    ),
    '',
  ].join('\n');
  // 只在没有这个文件、或内容和要生成的一样时才写：学习者改过的（哪怕留着生成标记）一律不动
  if (!existsSync(workspaceTsconfig)) {
    writeFileSync(workspaceTsconfig, config);
  } else if (
    readFileSync(workspaceTsconfig, 'utf8') !== config &&
    !sameAsStarter(workspaceTsconfig, join(starterDir, 'tsconfig.json'))
  ) {
    // 起始代码自带的 tsconfig（如 R.8 故意给的）学习者没改过时，是课程有意的配置，不提示改它
    notes.push(
      `保留了 workspace 里已有的 tsconfig.json；编辑器报找不到类型时，让它 extends ${posixPath(relative(workspaceDir, lessonTsconfig))}。`,
    );
  }
  return notes;
}

function sameAsStarter(file: string, starterFile: string): boolean {
  return (
    existsSync(starterFile) && readFileSync(file, 'utf8') === readFileSync(starterFile, 'utf8')
  );
}

function preparePython(
  { lessonDir, workspaceDir, starterDir, solutionDir }: LessonLocation,
  repoRoot: string,
  progress: (line: string) => void,
): EditorEnv {
  const notes: string[] = [];
  const coursePython = venvPython(lessonDir);
  // 先建好判题和示例用的课程环境。第一次要下载依赖，uv 的进度直接显示出来
  // 已经装好的（如 reset 时）不再说「第一次需要下载依赖」；只建了一半的（如上次断网）照样要下载
  const synced =
    existsSync(coursePython) &&
    spawnSync('uv', ['sync', '--check', '--quiet', '--project', lessonDir], {
      stdio: 'ignore',
      timeout: 60_000,
      windowsHide: true,
    }).status === 0;
  progress(
    synced
      ? '正在检查课程的虚拟环境（uv sync）……'
      : '正在准备课程的虚拟环境（uv sync，第一次需要下载依赖）……',
  );
  const sync = spawnSync('uv', ['sync', '--project', lessonDir], {
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout: 5 * 60_000,
    windowsHide: true,
  });
  if (sync.error !== undefined || sync.status !== 0) {
    const code = sync.error !== undefined && 'code' in sync.error ? sync.error.code : undefined;
    const reason =
      code === 'ENOENT'
        ? '没有找到 uv，安装方法：https://docs.astral.sh/uv/getting-started/installation/'
        : code === 'ETIMEDOUT'
          ? 'uv sync 超过 5 分钟没有完成，多半是网络慢或下载卡住了'
          : '原因见上面 uv 的输出';
    // 解释器还不存在，不写编辑器设置，也不说「已自动选好」
    return { notes: [`没能准备课程的虚拟环境（${reason}）。`], ready: false };
  }

  // 练习本身是 uv 项目时，环境由课文里的命令创建。起始代码可能还没写出 pyproject.toml。
  const ownProject = [starterDir, solutionDir].some((dir) =>
    existsSync(join(dir, 'pyproject.toml')),
  );
  const editorProject = ownProject ? workspaceDir : lessonDir;
  const python = venvPython(editorProject);
  const pythonPath = posixPath(relative(repoRoot, python));
  notes.push(
    `编辑器的 Python 解释器请选${ownProject ? '练习目录' : '课程'}的虚拟环境：${pythonPath}`,
  );
  const hasPython = existsSync(python);
  if (ownProject && !hasPython) {
    notes.push('  按课文在练习目录里运行 uv sync 后，这个解释器才会出现。');
  }

  const vscode = setVscodeInterpreter(workspaceDir, posixPath(python));
  if (vscode.status === 'written') {
    notes.push('  已将路径写入 VS Code 的默认解释器设置（.vscode/settings.json）。');
  } else if (vscode.status === 'existing') {
    notes.push('  VS Code 的默认解释器设置已指向此路径。');
  } else {
    notes.push(`  ${vscode.reason}如需切换，在 VS Code 里手动选择上面的路径。`);
  }
  if (hasPython) {
    notes.push('  PyCharm：设置 → Python 解释器 → 添加解释器 → 选择现有环境，填上面的路径。');
  }

  // Pylance、basedpyright 等基于 pyright 的编辑器插件读这个文件；已经有了就不覆盖
  const pyright = join(workspaceDir, 'pyrightconfig.json');
  const venvPath = ownProject ? '.' : posixPath(relative(workspaceDir, editorProject));
  if (!existsSync(pyright)) {
    writeFileSync(pyright, `${JSON.stringify({ venvPath, venv: '.venv' }, null, 2)}\n`);
  } else if (ownProject) {
    notes.push(
      '  已保留 pyrightconfig.json。如它还指向课程环境，将 venvPath 改为 "."，venv 设为 ".venv"。',
    );
  }

  return { notes, ready: true };
}

/**
 * 只改 .vscode/settings.json 里的解释器这一项，其余设置原样保留。
 * 文件带注释、不是对象，或学习者已经设了别的解释器时不写，返回原因。
 */
export function setVscodeInterpreter(
  workspaceDir: string,
  python: string,
): { status: 'written' } | { status: 'existing' } | { status: 'preserved'; reason: string } {
  const dir = join(workspaceDir, '.vscode');
  const file = join(dir, 'settings.json');
  let settings: Record<string, unknown> = {};
  if (existsSync(file)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // VS Code 自己写的文件常带注释，这种文件不能安全地改写
      return { status: 'preserved', reason: '.vscode/settings.json 带注释或格式不对，已保留。' };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {
        status: 'preserved',
        reason: '.vscode/settings.json 的内容不是设置对象，已保留。',
      };
    }
    settings = parsed as Record<string, unknown>;
    const current = settings['python.defaultInterpreterPath'];
    if (current !== undefined) {
      const currentPath =
        typeof current === 'string'
          ? resolve(workspaceDir, current.replace(/^\$\{workspaceFolder\}(?=[/\\])/, workspaceDir))
          : undefined;
      if (currentPath !== undefined && relative(currentPath, python) === '') {
        return { status: 'existing' };
      }
      return { status: 'preserved', reason: '.vscode/settings.json 里已经有解释器设置，已保留。' };
    }
  }
  settings['python.defaultInterpreterPath'] = python;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  return { status: 'written' };
}
