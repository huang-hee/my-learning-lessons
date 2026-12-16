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
import { join, relative } from 'node:path';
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

function linkNodeModules(lessonModules: string, link: string, workspaceDir: string): string[] {
  const existing = lstatOrUndefined(link);
  if (existing !== undefined && !existing.isSymbolicLink()) {
    // 真实的目录或文件（比如学习者自己装了依赖）：不删，只提醒
    return ['workspace 里已经有 node_modules（不是链接），没有改成指向课程依赖的链接。'];
  }
  if (existing !== undefined) {
    if (pointsTo(link, lessonModules)) return [];
    if (existsSync(link)) {
      // 学习者自己建的、仍然有效的链接：不替换，只提醒
      return ['workspace 里的 node_modules 链接指向别处，没有改成指向课程依赖。'];
    }
    // 失效的链接：只删除链接本身，不递归，避免顺着链接删到别处的文件
    unlinkSync(link);
  }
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
  { lessonDir, workspaceDir, starterDir }: LessonLocation,
  repoRoot: string,
): string[] {
  const notes: string[] = [];
  const lessonModules = join(lessonDir, 'node_modules');
  if (existsSync(lessonModules)) {
    notes.push(...linkNodeModules(lessonModules, join(workspaceDir, 'node_modules'), workspaceDir));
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
  { lessonDir, workspaceDir }: LessonLocation,
  repoRoot: string,
  progress: (line: string) => void,
): EditorEnv {
  const notes: string[] = [];
  const python = venvPython(lessonDir);
  // 先建好课程的虚拟环境，编辑器才有解释器可选。第一次要下载依赖，uv 的进度直接显示出来
  // 已经装好的（如 reset 时）不再说「第一次需要下载依赖」；只建了一半的（如上次断网）照样要下载
  const synced =
    existsSync(python) &&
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

  const vscode = setVscodeInterpreter(workspaceDir, posixPath(python));
  // Pylance、basedpyright 等基于 pyright 的编辑器插件读这个文件；已经有了就不覆盖
  const pyright = join(workspaceDir, 'pyrightconfig.json');
  if (!existsSync(pyright)) {
    writeFileSync(
      pyright,
      `${JSON.stringify({ venvPath: posixPath(relative(workspaceDir, lessonDir)), venv: '.venv' }, null, 2)}\n`,
    );
  }

  notes.push(
    `编辑器的 Python 解释器请选课程的虚拟环境：${posixPath(relative(repoRoot, python))}`,
    // 说明要和实际一致：只有真的写进了 settings.json，才说 VS Code 已经选好
    vscode.written
      ? '  VS Code 已自动选好（.vscode/settings.json）；PyCharm：设置 → Python 解释器 → 添加解释器 → 选择现有环境，填上面的路径。'
      : `  ${vscode.reason}在 VS Code 里手动选择上面的解释器；PyCharm：设置 → Python 解释器 → 添加解释器 → 选择现有环境，填上面的路径。`,
  );
  return { notes, ready: true };
}

/**
 * 只改 .vscode/settings.json 里的解释器这一项，其余设置原样保留。
 * 文件带注释、不是对象，或学习者已经设了别的解释器时不写，返回原因。
 */
export function setVscodeInterpreter(
  workspaceDir: string,
  python: string,
): { written: true } | { written: false; reason: string } {
  const dir = join(workspaceDir, '.vscode');
  const file = join(dir, 'settings.json');
  let settings: Record<string, unknown> = {};
  if (existsSync(file)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // VS Code 自己写的文件常带注释，这种文件不能安全地改写
      return { written: false, reason: '.vscode/settings.json 带注释或格式不对，没有修改；' };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { written: false, reason: '.vscode/settings.json 的内容不是设置对象，没有修改；' };
    }
    settings = parsed as Record<string, unknown>;
    const current = settings['python.defaultInterpreterPath'];
    if (typeof current === 'string' && current !== python) {
      return { written: false, reason: '.vscode/settings.json 里已经设了别的解释器，没有修改；' };
    }
  }
  settings['python.defaultInterpreterPath'] = python;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  return { written: true };
}
