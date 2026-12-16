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
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { build, type Rolldown } from 'vite';

/**
 * 判题和示例共用：把学习者的包复制到临时目录里构建、打包清单、装给一个假的使用方，
 * 再从使用方的角度检查。构建产物只出现在临时目录，不写进课程目录和 workspace。
 */

export const PACKAGE_NAME = '@mll/chat-ui';
const LESSON_DIR = fileURLToPath(new URL('..', import.meta.url));
const LESSON_MODULES = join(LESSON_DIR, 'node_modules');
const isWindows = process.platform === 'win32';

/** 复制学习者的包时跳过的目录：依赖由课程目录提供，旧的构建产物不能混进这次的结果 */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.vite']);

export interface PackageJson {
  name?: string;
  main?: string;
  exports?: unknown;
  files?: string[];
  sideEffects?: boolean | string[];
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface Workspace {
  /** 临时目录，结束时整个删掉 */
  root: string;
  /** 学习者的包的副本，在这里构建和打包 */
  packageDir: string;
  /** 假的使用方：node_modules 里只有发布清单里的文件 */
  consumerDir: string;
  cleanup(): void;
}

export function createWorkspace(targetDir: string): Workspace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'r8-package-')));
  const packageDir = join(root, 'package');
  cpSync(targetDir, packageDir, {
    recursive: true,
    filter: (source) => !SKIPPED_DIRS.has(basename(source)),
  });
  link(LESSON_MODULES, join(packageDir, 'node_modules'));
  return {
    root,
    packageDir,
    consumerDir: join(root, 'consumer'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function link(target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  // Windows 上目录链接用 junction，不需要管理员权限
  symlinkSync(target, path, isWindows ? 'junction' : 'dir');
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

/** Vitest 写进环境变量的值：NODE_ENV=test 会让构建换成开发版的 JSX 运行时，和学习者自己构建时不一样 */
const TEST_RUNNER_ENV = new Set(['NODE_ENV', 'TEST', 'BASE_URL', 'MODE', 'DEV', 'PROD', 'SSR']);

/**
 * 构建用的环境变量，要和学习者在终端里运行 pnpm build 时一样：
 * 去掉测试工具加的变量；npm 会从 npm_* 变量读配置，pnpm 留下的这些变量交给 npm 会报一堆警告，也去掉。
 */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !TEST_RUNNER_ENV.has(key) &&
        !key.startsWith('VITEST') &&
        !key.toLowerCase().startsWith('npm_'),
    ),
  );
}

function run(command: string, args: string[], cwd: string, timeoutMs: number) {
  return new Promise<CommandResult>((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...cleanEnv(), NO_COLOR: '1', FORCE_COLOR: '0' },
      // npm 在 Windows 上是 npm.cmd，要经过 shell 才能启动
      shell: isWindows,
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
      resolve({ exitCode: null, timedOut, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, timedOut, stdout, stderr });
    });
  });
}

function lastLines(text: string, count: number): string {
  const lines = text.trimEnd().split('\n');
  return lines.slice(-count).join('\n');
}

// region build
export type BuildResult = { ok: true; output: string } | { ok: false; reason: string };

/** 运行包自己的 build 脚本，和学习者在 workspace 里运行 pnpm build 是同一条命令。 */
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
// endregion build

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

/** 构建产物：dist 下的全部文件，路径带上 dist/ */
export function listDist(packageDir: string): OutputFile[] {
  return listFiles(join(packageDir, 'dist'), packageDir);
}

// region react-marker
/** React 的元素类型标记，只出现在 react 和 react/jsx-runtime 自己的代码里 */
const REACT_MARKER = 'react.transitional.element';

/** 产物里哪些 JS 文件带着 React 自己的代码 */
export function filesWithReact(packageDir: string): OutputFile[] {
  return listDist(packageDir).filter(
    (file) =>
      /\.[cm]?js$/.test(file.path) &&
      readFileSync(join(packageDir, file.path), 'utf8').includes(REACT_MARKER),
  );
}
// endregion react-marker

export type PackResult = { ok: true; files: OutputFile[] } | { ok: false; reason: string };

/** npm pack --dry-run：只列出发布时会打进包里的文件，不生成压缩包，也不联网。 */
export async function packList(packageDir: string): Promise<PackResult> {
  const result = await run(
    'npm',
    ['pack', '--dry-run', '--json', '--ignore-scripts'],
    packageDir,
    30_000,
  );
  if (result.exitCode !== 0) {
    return {
      ok: false,
      reason: `npm pack 失败（退出码 ${result.exitCode}）：\n${lastLines(result.stderr || result.stdout, 8)}`,
    };
  }
  try {
    const [report] = JSON.parse(result.stdout) as [{ files: OutputFile[] }];
    const files = report.files
      .map(({ path, size }) => ({ path, size }))
      .sort((a, b) => a.path.localeCompare(b.path));
    return { ok: true, files };
  } catch {
    return { ok: false, reason: `没能读懂 npm pack 的输出：\n${lastLines(result.stdout, 8)}` };
  }
}

/**
 * 模拟使用方安装这个包：只把发布清单里的文件放进使用方的 node_modules，
 * 清单外的文件（比如没列进 files 的产物）使用方拿不到。React 由使用方自己提供。
 */
export function installForConsumer(workspace: Workspace, files: readonly OutputFile[]): void {
  const installed = join(workspace.consumerDir, 'node_modules', ...PACKAGE_NAME.split('/'));
  for (const file of files) {
    const to = join(installed, file.path);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(workspace.packageDir, file.path), to);
  }
  for (const name of ['react', 'react-dom', '@types/react', '@types/react-dom']) {
    link(
      realpathSync(join(LESSON_MODULES, name)),
      join(workspace.consumerDir, 'node_modules', name),
    );
  }
}

// region consumer-import
/** 使用方的 Node 脚本：按包名导入、渲染两个组件，再按包名解析样式文件 */
const CONSUMER_SCRIPT = `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const result = {};
try {
  const ui = await import('${PACKAGE_NAME}');
  result.exports = Object.keys(ui).sort();
  result.html = renderToStaticMarkup(
    createElement('div', null,
      createElement(ui.MessageBubble, { role: 'assistant', text: '你好' }),
      createElement(ui.TypingIndicator)),
  );
} catch (error) {
  result.importError = String(error?.message ?? error).split('\\n')[0];
}
try {
  result.cssUrl = import.meta.resolve('${PACKAGE_NAME}/styles.css');
} catch (error) {
  result.cssError = String(error?.message ?? error).split('\\n')[0];
}
console.log(JSON.stringify(result));
`;
// endregion consumer-import

export interface ConsumerImport {
  exports?: string[];
  html?: string;
  importError?: string;
  /** 按包名解析到的样式文件的绝对路径 */
  cssPath?: string;
  cssError?: string;
}

export async function importAsConsumer(workspace: Workspace): Promise<ConsumerImport> {
  const script = join(workspace.consumerDir, 'use-package.mjs');
  writeFileSync(script, CONSUMER_SCRIPT);
  const result = await run(process.execPath, [script], workspace.consumerDir, 20_000);
  const line = result.stdout.trim().split('\n').at(-1) ?? '';
  // 报错里的路径是临时目录，只留使用方目录下的那一段，如 node_modules/@mll/chat-ui/src/index.ts
  const shorten = (text: string | undefined) =>
    text
      ?.replaceAll(pathToFileURL(workspace.consumerDir).href + '/', '')
      .replaceAll(workspace.consumerDir + sep, '');
  try {
    const parsed = JSON.parse(line) as ConsumerImport & { cssUrl?: string };
    return {
      ...parsed,
      importError: shorten(parsed.importError),
      cssError: shorten(parsed.cssError),
      ...(parsed.cssUrl === undefined ? {} : { cssPath: fileURLToPath(parsed.cssUrl) }),
    };
  } catch {
    const output = lastLines(`${result.stdout}${result.stderr}`, 8);
    return { importError: `使用方的脚本没有正常结束：\n${output}` };
  }
}

// region consumer-types
const GOOD_USAGE = `
import { MessageBubble, TypingIndicator, type MessageBubbleProps } from '${PACKAGE_NAME}';
const props: MessageBubbleProps = { role: 'assistant', text: '你好' };
export const view = [<MessageBubble {...props} />, <TypingIndicator label="正在生成" />];
`;
const WRONG_USAGE = `
import { MessageBubble } from '${PACKAGE_NAME}';
export const view = <MessageBubble role="robot" text="你好" />;
`;
// endregion consumer-types

export interface TypeReport {
  /** 正确用法报的错，应当为空 */
  goodErrors: string[];
  /** 错误用法（role 写成不存在的值）报的错，应当不为空 */
  wrongErrors: string[];
  /** 编译器为这个包读到的文件（类型声明或源码），相对使用方的 node_modules/@mll/chat-ui */
  packageFiles: string[];
}

/** 用 TypeScript 以使用方的身份检查：按包名导入能拿到组件的类型，写错属性会报错。 */
export function checkConsumerTypes(workspace: Workspace): TypeReport {
  const good = join(workspace.consumerDir, 'good.tsx');
  const wrong = join(workspace.consumerDir, 'wrong.tsx');
  writeFileSync(good, GOOD_USAGE);
  writeFileSync(wrong, WRONG_USAGE);
  const program = ts.createProgram([good, wrong], {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  });
  const installed = join(workspace.consumerDir, 'node_modules', ...PACKAGE_NAME.split('/'));
  const errorsOf = (file: string): string[] =>
    ts
      .getPreEmitDiagnostics(program, program.getSourceFile(file))
      .filter((diagnostic) => diagnostic.file?.fileName === file)
      .map((diagnostic) => {
        const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').split('\n')[0];
        // 报错里的路径是临时目录，只留使用方目录下的那一段
        return `TS${diagnostic.code}：${text?.replaceAll(workspace.consumerDir + sep, '')}`;
      });
  return {
    goodErrors: errorsOf(good),
    wrongErrors: errorsOf(wrong),
    packageFiles: program
      .getSourceFiles()
      .map((file) => file.fileName)
      .filter((name) => name.startsWith(installed))
      .map((name) => relative(installed, name).split(sep).join('/'))
      .sort(),
  };
}

// region consumer-bundle
export type BundleResult = { ok: true; code: string } | { ok: false; reason: string };

/**
 * 使用方只导入 MessageBubble，用 Vite 打包一次，返回打包后的代码。
 * React 留作外部依赖，产物里只剩使用方的代码和用到的组件。
 */
export async function bundleConsumer(workspace: Workspace): Promise<BundleResult> {
  const entry = join(workspace.consumerDir, 'only-bubble.js');
  writeFileSync(
    entry,
    `import { MessageBubble } from '${PACKAGE_NAME}';\nexport default MessageBubble;\n`,
  );
  try {
    const result = await build({
      root: workspace.consumerDir,
      configFile: false,
      logLevel: 'silent',
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ['es'] },
        rolldownOptions: { external: [/^react(-dom)?($|\/)/] },
      },
    });
    const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
    const code = outputs
      .flatMap((output) => output.output)
      .map((file) => (file.type === 'chunk' ? file.code : ''))
      .join('\n')
      // 打包工具在每段代码前注明来自哪个文件，路径是临时目录，只留使用方目录下的那一段
      .replace(/^(\s*\/\/ ).*?\/consumer\//gm, '$1');
    return { ok: true, code };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: lastLines(message, 6) };
  }
}
// endregion consumer-bundle

export function formatSize(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(2)} kB` : `${bytes} B`;
}

/** 打进产物的依赖带着本机的完整路径，只留 node_modules 之后的部分 */
function shortPath(path: string): string {
  const index = path.lastIndexOf('node_modules/');
  return index === -1 ? path : `dist/…/${path.slice(index)}`;
}

/** 给判题说明用：把一组文件写成「路径（大小）」，太多时只列前几个 */
export function describeFiles(files: readonly OutputFile[], limit = 8): string {
  const shown = files
    .slice(0, limit)
    .map((file) => `${shortPath(file.path)}（${formatSize(file.size)}）`);
  if (files.length > limit) shown.push(`……共 ${files.length} 个文件`);
  return shown.join('\n');
}
