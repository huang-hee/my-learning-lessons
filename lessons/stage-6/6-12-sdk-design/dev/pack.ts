import { execFile, type ExecFileException } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

/**
 * 把 SDK 复制到临时目录里构建、打包，再装进一个空项目。判题和 examples/external.ts 共用。
 * 全程离线，构建产物和压缩包只出现在临时目录。
 */

const MODULES = join(import.meta.dirname, '..', 'node_modules');
const TSC = join(MODULES, 'typescript', 'bin', 'tsc');
const isWindows = process.platform === 'win32';
/** 依赖用课程目录的；以前构建的产物不带过去 */
const SKIPPED = new Set(['node_modules', 'dist']);

export interface CommandResult {
  ok: boolean;
  /** 标准输出和标准错误合在一起，用来说明失败原因 */
  output: string;
  stdout: string;
}

export function run(command: string, args: string[], cwd: string): Promise<CommandResult> {
  // 去掉 pnpm 和测试工具留下的变量，和自己在终端里运行时一样
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(npm_|NODE_ENV$|VITEST)/i.test(name)),
  );
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      // Windows 上的 npm 是一个 .cmd 文件，要经过 shell
      { cwd, env, timeout: 60_000, encoding: 'utf8', shell: isWindows && command === 'npm' },
      (error: ExecFileException | null, stdout, stderr) => {
        const output = [stdout, stderr].filter((text) => text.trim() !== '').join('\n');
        resolve({ ok: error === null, output: output.trim() || (error?.message ?? ''), stdout });
      },
    );
  });
}

export function tsc(args: string[], cwd: string): Promise<CommandResult> {
  return run(process.execPath, [TSC, ...args], cwd);
}

export interface Installed {
  /** 装好 SDK 的空项目 */
  appDir: string;
  /** 压缩包里的文件，已排序 */
  files: string[];
}

export type InstallResult = { ok: true; value: Installed } | { ok: false; reason: string };

export interface PackRoom {
  /** SDK 的副本，打包之前可以往里放别的文件 */
  packageDir: string;
  install(): Promise<InstallResult>;
  /** 用使用方的配置检查类型，返回每个文件的错误。一起检查比逐个检查快得多 */
  checkTypes(files: string[]): Promise<Map<string, string[]>>;
  dispose(): void;
}

export function createPackRoom(target: string): PackRoom {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mll-6.12-')));
  const packageDir = join(root, 'sdk');
  const appDir = join(root, 'app');
  cpSync(target, packageDir, {
    recursive: true,
    filter: (source) => !SKIPPED.has(basename(source)) && !source.endsWith('.tgz'),
  });
  symlinkSync(MODULES, join(packageDir, 'node_modules'), isWindows ? 'junction' : 'dir');
  mkdirSync(appDir);
  const npmFlags = ['--offline', '--ignore-scripts', '--no-update-notifier'];
  const cache = ['--cache', join(root, 'npm-cache')];

  async function install(): Promise<InstallResult> {
    const built = await tsc(['-p', 'tsconfig.build.json'], packageDir);
    if (!built.ok) return { ok: false, reason: `构建失败：${built.output}` };

    const packed = await run(
      'npm',
      ['pack', '--json', ...npmFlags, ...cache, '--pack-destination', root],
      packageDir,
    );
    if (!packed.ok) return { ok: false, reason: `npm pack 失败：${packed.output}` };
    const [report] = JSON.parse(packed.stdout) as [
      { filename: string; files: Array<{ path: string }> },
    ];

    const manifest = { private: true, type: 'module' };
    await writeFile(join(appDir, 'package.json'), JSON.stringify(manifest));
    const installed = await run(
      'npm',
      ['install', join(root, report.filename), '--no-audit', '--no-fund', ...npmFlags, ...cache],
      appDir,
    );
    if (!installed.ok) return { ok: false, reason: `npm install 失败：${installed.output}` };
    return { ok: true, value: { appDir, files: report.files.map(({ path }) => path).sort() } };
  }

  return {
    packageDir,
    install,
    async checkTypes(files) {
      const { output } = await tsc(
        [
          ...['--ignoreConfig', '--noEmit', '--strict', '--pretty', 'false'],
          ...['--module', 'nodenext', '--target', 'es2024'],
          ...['--types', 'node', '--typeRoots', join(MODULES, '@types')],
          ...files,
        ],
        appDir,
      );
      const errors = output.split(/\r?\n/).filter((line) => line.includes('error TS'));
      return new Map(
        files.map((file) => [file, errors.filter((line) => line.startsWith(`${file}(`))]),
      );
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** README 里第一段 ts 代码 */
export async function readmeExample(packageDir: string): Promise<string | undefined> {
  const text = await readFile(join(packageDir, 'README.md'), 'utf8').catch(() => '');
  return /```ts\r?\n([\s\S]*?)```/.exec(text)?.[1];
}
