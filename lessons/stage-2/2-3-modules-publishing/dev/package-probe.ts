import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import ts from 'typescript';

/**
 * 判题和示例共用：把学习者的包复制到临时目录里构建、用 npm pack 打出压缩包、解包给一个假的使用方，
 * 再用真实的子进程从使用方的角度检查。构建产物和压缩包只出现在临时目录，不写进课程目录和 workspace。
 */

export const PACKAGE_NAME = '@mll/retry';
const LESSON_DIR = fileURLToPath(new URL('..', import.meta.url));
const LESSON_MODULES = join(LESSON_DIR, 'node_modules');
const isWindows = process.platform === 'win32';

/** 复制学习者的包时跳过的目录和文件：依赖由课程目录提供，旧的构建产物和压缩包不能混进这次的结果 */
const SKIPPED = new Set(['node_modules', 'dist', '.vite']);

export interface PackageJson {
  name?: string;
  type?: string;
  main?: string;
  types?: string;
  exports?: unknown;
  files?: string[];
  scripts?: Record<string, string>;
}

export interface Workspace {
  /** 临时目录，结束时整个删掉 */
  root: string;
  /** 学习者的包的副本，在这里构建和打包 */
  packageDir: string;
  /** 假的使用方：node_modules 里只有压缩包里的文件 */
  consumerDir: string;
  /** 这个包装到使用方的位置 */
  installedDir: string;
  cleanup(): void;
}

export function createWorkspace(targetDir: string): Workspace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lesson-2-3-')));
  const packageDir = join(root, 'package');
  cpSync(targetDir, packageDir, {
    recursive: true,
    filter: (source) => !SKIPPED.has(basename(source)) && !source.endsWith('.tgz'),
  });
  // Windows 上目录链接用 junction，不需要管理员权限
  symlinkSync(LESSON_MODULES, join(packageDir, 'node_modules'), isWindows ? 'junction' : 'dir');
  const consumerDir = join(root, 'consumer');
  return {
    root,
    packageDir,
    consumerDir,
    installedDir: join(consumerDir, 'node_modules', ...PACKAGE_NAME.split('/')),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export function readPackageJson(dir: string): PackageJson {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as PackageJson;
}

export interface CommandResult {
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

/** Vitest 写进环境变量的值：NODE_ENV=test 会改变构建的行为，和学习者自己构建时不一样 */
const TEST_RUNNER_ENV = new Set(['NODE_ENV', 'TEST', 'BASE_URL', 'MODE', 'DEV', 'PROD', 'SSR']);

/**
 * 子进程的环境变量要和学习者在终端里运行时一样：去掉测试工具加的变量；
 * npm 会从 npm_* 变量读配置，pnpm 留下的这些变量交给 npm 会报一堆警告，也去掉。
 */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !TEST_RUNNER_ENV.has(key) &&
        !key.startsWith('VITEST') &&
        !key.toLowerCase().startsWith('npm_') &&
        key !== 'NODE_OPTIONS',
    ),
  );
}

export function run(
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...cleanEnv(), NO_COLOR: '1', FORCE_COLOR: '0' },
      // npm 在 Windows 上是 npm.cmd，要经过 shell 才能启动
      shell: isWindows && command === 'npm',
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ exitCode: null, timedOut, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ exitCode: code, timedOut, stdout, stderr });
    });
  });
}

export function lastLines(text: string, count: number): string {
  return text.trimEnd().split('\n').slice(-count).join('\n');
}

export type BuildResult = { ok: true; output: string } | { ok: false; reason: string };

/** 运行包自己的 build 脚本，和学习者在 workspace 里运行 npm run build 是同一条命令。 */
export async function runBuild(packageDir: string): Promise<BuildResult> {
  const script = readPackageJson(packageDir).scripts?.['build'];
  if (script === undefined) {
    return { ok: false, reason: 'package.json 的 scripts 里没有 build，不知道怎么构建这个包' };
  }
  const result = await run('npm', ['run', 'build', '--silent'], packageDir, 60_000);
  const output = `${result.stdout}${result.stderr}`;
  if (result.timedOut) return { ok: false, reason: `构建「${script}」超过 60 秒没有结束` };
  if (result.exitCode !== 0) {
    return {
      ok: false,
      reason: `构建「${script}」失败（退出码 ${result.exitCode}），输出的最后几行：\n${lastLines(output, 12)}`,
    };
  }
  return { ok: true, output };
}

export interface OutputFile {
  /** 相对包目录，用 / 分隔 */
  path: string;
  size: number;
}

export function listFiles(dir: string, base = dir): OutputFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return listFiles(path, base);
      return [{ path: relative(base, path).split(sep).join('/'), size: statSync(path).size }];
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

// region pack
export type PackResult =
  { ok: true; tarball: string; files: OutputFile[] } | { ok: false; reason: string };

/**
 * npm pack 打出真的压缩包，和发布时上传的是同一个文件。
 * --offline、--no-update-notifier：不联网；--cache 指到临时目录：不往使用者的 ~/.npm 里写缓存和日志；
 * --ignore-scripts：包里写了 prepack 之类的脚本也不运行，前面已经构建过。
 */
export async function packTarball(workspace: Workspace): Promise<PackResult> {
  const result = await run(
    'npm',
    [
      'pack',
      '--json',
      '--ignore-scripts',
      '--offline',
      '--no-update-notifier',
      '--cache',
      join(workspace.root, 'npm-cache'),
      '--pack-destination',
      workspace.root,
    ],
    workspace.packageDir,
    30_000,
  );
  if (result.exitCode !== 0) {
    return {
      ok: false,
      reason: `npm pack 失败（退出码 ${result.exitCode}）：\n${lastLines(result.stderr || result.stdout, 8)}`,
    };
  }
  try {
    const [report] = JSON.parse(result.stdout) as [{ filename: string; files: OutputFile[] }];
    const files = report.files
      .map(({ path, size }) => ({ path, size }))
      .sort((a, b) => a.path.localeCompare(b.path));
    return { ok: true, tarball: join(workspace.root, report.filename), files };
  } catch {
    return { ok: false, reason: `没能读懂 npm pack 的输出：\n${lastLines(result.stdout, 8)}` };
  }
}
// endregion pack

// region extract
/**
 * 把压缩包直接解到使用方的 node_modules 里，相当于 npm install 这个压缩包：
 * 使用方拿到的正好是压缩包里的文件。不经过 npm install，就不联网、不碰 npm 缓存、不生成锁文件，
 * 也不依赖系统里有没有 tar 命令（Windows 上不一定有）。这个包没有依赖，不需要 npm 替它装别的。
 *
 * 压缩包是 gzip 压缩的 tar：每个文件前面一个 512 字节的头，记着文件名、大小和类型，
 * 内容按 512 字节补齐。npm 打的包里每个文件都在 package/ 目录下，解出来时去掉这一层。
 */
export function extractTarball(tarball: string, destination: string): void {
  const data = gunzipSync(readFileSync(tarball));
  const text = (start: number, length: number) =>
    data
      .subarray(start, start + length)
      .toString('utf8')
      .replace(/\0.*$/s, '');
  let offset = 0;
  let longName: string | undefined;
  while (offset + 512 <= data.length) {
    const name = text(offset, 100);
    if (name === '') break; // 两个全零的块表示结束
    const size = Number.parseInt(text(offset + 124, 12).trim() || '0', 8);
    const type = text(offset + 156, 1);
    const prefix = text(offset + 345, 155);
    const body = data.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      // PAX 扩展头：路径超过 100 字节时，真正的路径写在这里，作用于下一个文件
      longName = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))?.[1];
      continue;
    }
    const fullName = longName ?? (prefix === '' ? name : `${prefix}/${name}`);
    longName = undefined;
    if (type !== '0' && type !== '') continue; // 只要普通文件，目录随文件一起建
    const relativePath = fullName.split('/').slice(1).join('/');
    const target = resolve(destination, relativePath);
    if (!target.startsWith(destination + sep)) {
      throw new Error(`压缩包里的路径跑到了目录外面：${fullName}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
}
// endregion extract

const CONSUMER_SCRIPT = join(LESSON_DIR, 'dev', 'consumer-script.mjs');

/** 准备好使用方：一个 type 为 module 的空项目，node_modules 里只有解开的这个包 */
export function installTarball(workspace: Workspace, tarball: string): void {
  mkdirSync(workspace.installedDir, { recursive: true });
  writeFileSync(
    join(workspace.consumerDir, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  extractTarball(tarball, workspace.installedDir);
  // 启动两种 Node 探针前只复制一次，避免一个进程读取时另一个调用重写脚本。
  cpSync(CONSUMER_SCRIPT, join(workspace.consumerDir, 'consumer.mjs'));
}

/** 使用方运行时的检查结果，见 consumer-script.mjs */
export interface Attempt<T> {
  ok: boolean;
  value?: T;
  error?: { code?: string; message: string };
}
export interface ResolvedEntry {
  /** 相对使用方 node_modules/@mll/retry，如 dist/index.js */
  path: string;
  format: 'ESM' | 'CommonJS';
}
export interface ConsumerReport {
  /** 运行时是否支持 require(esm) */
  requireModule: boolean;
  esmResolve: Attempt<ResolvedEntry>;
  cjsResolve: Attempt<ResolvedEntry>;
  esm: Attempt<{ exports: string[]; value: unknown }>;
  cjs: Attempt<{ exports: string[]; value: unknown }>;
  /** 两边都导入成功时才有 */
  shared?: {
    sameClass: boolean;
    /** require 拿到的 retry 抛出的错误，是不是 import 拿到的 RetryError 的实例 */
    instanceOfImported: boolean;
    importStats: unknown;
    requireStats: unknown;
  };
  subpathImport: Attempt<string>;
  subpathRequire: Attempt<string>;
  /** 内部文件：ok 为 true 表示导入成功了（不应当） */
  internals: { specifier: string; how: 'import' | 'require'; result: Attempt<string> }[];
}

/**
 * 在使用方的目录里起一个真的 Node 子进程，用 import 和 require 各加载一次这个包。
 * requireModule 为 false 时加上 --no-require-module：关掉 require(esm)，相当于 20.19、22.12 之前的 Node。
 */
export async function runConsumer(
  workspace: Workspace,
  requireModule: boolean,
): Promise<ConsumerReport | { failed: string }> {
  const script = join(workspace.consumerDir, 'consumer.mjs');
  const args = [...(requireModule ? [] : ['--no-require-module']), script];
  const result = await run(process.execPath, args, workspace.consumerDir, 20_000);
  const line = result.stdout.trim().split('\n').at(-1) ?? '';
  try {
    const report = JSON.parse(line) as ConsumerReport;
    return shortenPaths(report, workspace);
  } catch {
    return {
      failed: `使用方的脚本没有正常结束（退出码 ${result.exitCode}）：\n${lastLines(`${result.stdout}${result.stderr}`, 8)}`,
    };
  }
}

/** 报错里的路径是临时目录，只留使用方目录下的那一段，如 node_modules/@mll/retry/dist/index.js */
function shortenPaths<T>(value: T, workspace: Workspace): T {
  const text = JSON.stringify(value)
    .replaceAll(`file://${workspace.consumerDir.split(sep).join('/')}/`, '')
    .replaceAll(JSON.stringify(workspace.consumerDir + sep).slice(1, -1), '');
  return JSON.parse(text) as T;
}

// region consumer-types
/** 使用方的 TypeScript 代码：正确的用法应当没有错误，写错参数类型应当报错 */
const GOOD_USAGE = `import { retry, RetryError, getStats, type RetryOptions } from '${PACKAGE_NAME}';
import { exponential } from '${PACKAGE_NAME}/backoff';

const options: RetryOptions = { retries: 2, backoff: exponential({ baseMs: 10 }) };
export const answer: Promise<number> = retry(async () => 42, options);
export const attempts: number = new RetryError(3, null).attempts;
export const calls: number = getStats().calls;
`;
const WRONG_USAGE = `import { retry } from '${PACKAGE_NAME}';
export const answer = retry(async () => 42, { retries: '3' });
`;
// endregion consumer-types

export interface TypeCase {
  /** 如「nodenext 的 ESM 文件（.mts）」 */
  label: string;
  goodErrors: string[];
  /** 写错参数类型时报的错，应当不为空 */
  wrongErrors: string[];
  /** 编译器为这个包读到的文件，相对 node_modules/@mll/retry */
  packageFiles: string[];
}

/** 用 TypeScript 以使用方的身份检查：nodenext 下的 ESM 文件和 CommonJS 文件，以及 bundler 解析。 */
export function checkConsumerTypes(workspace: Workspace): TypeCase[] {
  const dir = workspace.consumerDir;
  const cases = [
    { label: 'nodenext 的 ESM 文件（.mts）', ext: 'mts', resolution: 'nodenext' },
    { label: 'nodenext 的 CommonJS 文件（.cts）', ext: 'cts', resolution: 'nodenext' },
    { label: 'bundler 解析（.ts）', ext: 'ts', resolution: 'bundler' },
  ] as const;
  for (const { ext } of cases) {
    writeFileSync(join(dir, `good.${ext}`), GOOD_USAGE);
    writeFileSync(join(dir, `wrong.${ext}`), WRONG_USAGE);
  }
  const base: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts'],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  };
  const programs = {
    nodenext: ts.createProgram(
      cases.filter((c) => c.resolution === 'nodenext').flatMap((c) => files(c.ext)),
      {
        ...base,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
      },
    ),
    bundler: ts.createProgram(files('ts'), {
      ...base,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    }),
  };
  function files(ext: string): string[] {
    return [join(dir, `good.${ext}`), join(dir, `wrong.${ext}`)];
  }
  return cases.map(({ label, ext, resolution }) => {
    const program = programs[resolution];
    const errorsOf = (file: string) =>
      ts
        .getPreEmitDiagnostics(program, program.getSourceFile(file))
        .filter((diagnostic) => diagnostic.file?.fileName === file)
        .map((diagnostic) => {
          const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
          return `TS${diagnostic.code}：${message.split('\n')[0]?.replaceAll(dir + sep, '')}`;
        });
    return {
      label,
      goodErrors: errorsOf(join(dir, `good.${ext}`)),
      wrongErrors: errorsOf(join(dir, `wrong.${ext}`)),
      packageFiles: program
        .getSourceFiles()
        .map((file) => file.fileName)
        .filter((name) => name.startsWith(workspace.installedDir + sep))
        .map((name) => relative(workspace.installedDir, name).split(sep).join('/'))
        .sort(),
    };
  });
}

/** 压缩包里不该有的文件：源码、测试、配置 */
export function unwantedFiles(files: readonly OutputFile[]): OutputFile[] {
  return files.filter(
    (file) =>
      file.path.startsWith('src/') ||
      file.path.startsWith('test/') ||
      /\.test\.[cm]?[jt]s$/.test(file.path) ||
      /^(vite\.config\.ts|tsconfig(\.\w+)?\.json)$/.test(file.path),
  );
}

export function formatSize(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(2)} kB` : `${bytes} B`;
}
