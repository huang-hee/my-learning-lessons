import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { CliContext } from '../context.ts';
import { prepareEditorEnv } from '../editor-env.ts';
import { CliError, ExitCode, type ExitCodeValue } from '../exit-codes.ts';
import { locateLesson, workspaceRoot, type LessonLocation } from '../lessons.ts';
import { renameStarterPoms } from '../maven-identity.ts';
import {
  detectServices,
  displayPath,
  ensureDirectory,
  missingServicesMessage,
  workspaceDependencies,
} from './shared.ts';

/** 复制起始代码时跳过的目录：依赖和缓存由课程目录统一管理，不该复制进 workspace。 */
const SKIPPED_NAMES = new Set([
  'node_modules',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  '.ruff_cache',
  '.mypy_cache',
  'dist',
  'target',
]);

const isWindows = process.platform === 'win32';

/** 同步等待，用在本来就是同步执行的重试里。 */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 重试前依次等待的毫秒数，合计约 4.5 秒 */
const RENAME_RETRY_DELAYS_MS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/**
 * 改名。Windows 上刚复制完的文件可能正被杀毒软件或索引服务打开，改名会暂时失败，
 * 遇到 EPERM、EACCES、EBUSY 时逐渐拉长间隔重试，有次数上限。
 */
export function renameWithRetry(
  from: string,
  to: string,
  { windows = isWindows, delaysMs = RENAME_RETRY_DELAYS_MS } = {},
): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const retryable = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      const delay = delaysMs[attempt];
      if (!windows || !retryable || delay === undefined) throw error;
      sleepSync(delay);
    }
  }
}

/** 删掉以前被强制中断（如 Ctrl+C 来不及清理）留下的临时目录。正在复制的不碰：只删 10 分钟前的。 */
export function removeStaleStaging(root: string, id: string): void {
  const prefix = `.tmp-${id}-`;
  for (const name of readdirSync(root)) {
    if (!name.startsWith(prefix)) continue;
    const path = join(root, name);
    // lstat 不跟随链接：失效的链接也能判断、能删；同时运行的另一个 start 可能刚删掉它
    let modified: number;
    try {
      modified = lstatSync(path).mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (Date.now() - modified > 10 * 60_000) rmSync(path, { recursive: true, force: true });
  }
}

/**
 * 先复制到 workspace 下的临时目录，全部复制成功后再改名成 workspace/<编号>。
 * 中途出错时不会留下半成品，否则再次 start 会以为「已经开始过」。
 * 返回 false 表示改名前别的 start 已经建好了这个目录（同时运行了两次 start）。
 */
function copyStarter(location: LessonLocation): boolean {
  const root = dirname(location.workspaceDir);
  mkdirSync(root, { recursive: true });
  removeStaleStaging(root, location.lesson.id);
  const staging = mkdtempSync(join(root, `.tmp-${location.lesson.id}-`));
  try {
    cpSync(location.starterDir, staging, {
      recursive: true,
      filter: (source) => !SKIPPED_NAMES.has(basename(source)),
    });
    renameStarterPoms(staging);
    // mkdtemp 建的目录只有自己能读写（0700），改回普通目录的权限
    chmodSync(staging, 0o777 & ~process.umask());
    renameWithRetry(staging, location.workspaceDir);
    return true;
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    const code = (error as NodeJS.ErrnoException).code;
    if ((code === 'ENOTEMPTY' || code === 'EEXIST') && existsSync(location.workspaceDir)) {
      return false;
    }
    throw error;
  }
}

function printNextSteps(
  ctx: CliContext,
  location: LessonLocation,
  notes: string[],
  { withReset = false } = {},
): void {
  const { out } = ctx;
  const { id } = location.lesson;
  for (const note of notes) out.log(note);
  if (notes.length > 0) out.log();
  out.log('接下来：');
  out.log(
    `  1. 在编辑器里打开 ${displayPath(ctx, location.workspaceDir)}，按课文「动手写」修改代码`,
  );
  out.log(`  2. 判题：pnpm lesson test ${id}`);
  out.log(
    `  3. 看参考答案的效果：pnpm lesson demo ${id}；看自己代码的效果：pnpm lesson demo ${id} --mine`,
  );
  if (withReset) {
    out.log(`  4. 想从头再来：pnpm lesson reset ${id}（会先把现有代码备份到 workspace/.backup）`);
  }
}

/**
 * 虚拟环境没装好（如断网）：代码已经在 workspace 里，但还不能运行和判题。
 * 结论放在最后，不再列接下来的步骤，退出码 3。
 */
function envNotReady(ctx: CliContext, notes: string[], conclusion: string): ExitCodeValue {
  const { out } = ctx;
  for (const note of notes) out.log(note);
  out.log();
  out.log(out.paint('failure', conclusion));
  return ExitCode.environment;
}

/**
 * 这节课要用的服务（PostgreSQL、Redis）还没有可用来源时提醒。不算失败：
 * 代码照样复制好，可以先读、先改，判题和示例之前装好即可。
 */
async function warnMissingServices(ctx: CliContext, location: LessonLocation): Promise<void> {
  const services = location.meta.services ?? [];
  if (services.length === 0) return;
  const missing = (await detectServices(ctx, services)).filter((detection) => !detection.ok);
  if (missing.length === 0) return;
  const { out } = ctx;
  out.log();
  out.log(out.paint('warning', missingServicesMessage(location, missing)));
  out.log();
  out.log(
    out.paint('warning', '代码已经复制好，可以先读、先改；判题和运行示例之前按上面的办法准备好。'),
  );
}

/** 复制起始代码到 workspace/<编号>，并准备编辑器环境。已经开始过的不覆盖。 */
export async function start(ctx: CliContext, input: string): Promise<ExitCodeValue> {
  const location = locateLesson(ctx.repoRoot, ctx.curriculum, input);
  const { out } = ctx;
  const { id, title } = location.lesson;
  ensureDirectory(ctx, location.starterDir, '起始代码目录');

  if (existsSync(location.workspaceDir) || !copyStarter(location)) {
    out.log(
      `${id} ${title} 已经开始过：${displayPath(ctx, location.workspaceDir)} 已存在，你的代码没有改动。`,
    );
    // 上次可能因为依赖没装等原因没准备好编辑器环境，这里补齐；只补缺的，不碰学习者的文件
    const modulesBefore = workspaceDependencies(location);
    const env = prepareEditorEnv(location, ctx.repoRoot, (line) => out.log(line));
    if (
      (modulesBefore === 'missing' || modulesBefore === 'broken') &&
      workspaceDependencies(location) === 'linked'
    ) {
      // 多半是在练习目录里运行过 npm install，删掉了链接
      out.log(
        `  已重新建好 ${displayPath(ctx, join(location.workspaceDir, 'node_modules'))}，指向课程依赖；练习目录里不用运行 npm install。`,
      );
    }
    if (!env.ready) {
      return envNotReady(
        ctx,
        env.notes,
        '你的代码还在，虚拟环境没装好；联网后再运行一次 start 即可补齐，不会动已有代码。',
      );
    }
    for (const note of env.notes) out.log(note);
    out.log(`  想从头再来：pnpm lesson reset ${id}（会先把现有代码备份到 workspace/.backup）`);
    await warnMissingServices(ctx, location);
    return ExitCode.ok;
  }

  const env = prepareEditorEnv(location, ctx.repoRoot, (line) => out.log(line));
  if (!env.ready) {
    return envNotReady(
      ctx,
      env.notes,
      '起始代码已复制好，虚拟环境没装好；联网后再运行一次 start 即可补齐，不会动已有代码。',
    );
  }
  out.log(
    out.paint(
      'success',
      `已开始 ${id} ${title}：起始代码复制到了 ${displayPath(ctx, location.workspaceDir)}`,
    ),
  );
  printNextSteps(ctx, location, env.notes, { withReset: true });
  await warnMissingServices(ctx, location);
  return ExitCode.ok;
}

function timestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** 先把现有代码整体移到 workspace/.backup/<编号>-<时间>，再恢复起始代码。 */
export function reset(ctx: CliContext, input: string, now: Date = new Date()): ExitCodeValue {
  const location = locateLesson(ctx.repoRoot, ctx.curriculum, input);
  const { out } = ctx;
  const { id, title } = location.lesson;
  ensureDirectory(ctx, location.starterDir, '起始代码目录');

  if (existsSync(location.workspaceDir)) {
    const backupRoot = join(workspaceRoot(ctx.repoRoot), '.backup');
    mkdirSync(backupRoot, { recursive: true });
    let backupDir = join(backupRoot, `${id}-${timestamp(now)}`);
    for (let suffix = 2; existsSync(backupDir); suffix += 1) {
      backupDir = join(backupRoot, `${id}-${timestamp(now)}-${suffix}`);
    }
    // 用移动而不是复制：快，而且备份里保留的就是原样的文件
    try {
      renameWithRetry(location.workspaceDir, backupDir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        // 「被占用」只在 Windows 上常见；macOS、Linux 上这几个错误码基本都是权限问题
        const reason = isWindows
          ? '目录可能正被编辑器或终端占用。先在编辑器里关闭这个目录'
          : '没有权限移动它。检查这个目录和 workspace/.backup 的权限';
        throw new CliError(
          `没能移动 ${displayPath(ctx, location.workspaceDir)}（${code}）：${reason}，再重新运行 pnpm lesson reset ${id}。`,
          ExitCode.environment,
        );
      }
      throw error;
    }
    out.log(`原来的代码已备份到 ${displayPath(ctx, backupDir)}`);
    // 备份目录换了位置，里面指向课程依赖的链接和配置都失效了
    out.log('  备份只用来对照或把代码复制回去，不能直接在那里运行和判题。');
  } else {
    out.log(`${displayPath(ctx, location.workspaceDir)} 还不存在，直接复制起始代码。`);
  }

  if (!copyStarter(location)) {
    throw new CliError(
      `${displayPath(ctx, location.workspaceDir)} 在恢复过程中被另一个命令建好了，这次没有覆盖。确认没有同时运行两个 start / reset 后再试。`,
      ExitCode.environment,
    );
  }
  const env = prepareEditorEnv(location, ctx.repoRoot, (line) => out.log(line));
  if (!env.ready) {
    return envNotReady(
      ctx,
      env.notes,
      '已恢复成起始代码，虚拟环境没装好；联网后再运行一次 start 即可补齐，不会动已有代码。',
    );
  }
  out.log(
    out.paint(
      'success',
      `已把 ${id} ${title} 恢复成起始代码：${displayPath(ctx, location.workspaceDir)}`,
    ),
  );
  printNextSteps(ctx, location, env.notes);
  return ExitCode.ok;
}
