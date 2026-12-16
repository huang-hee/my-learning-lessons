import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import {
  compareVersions,
  extractVersion,
  POSTGRES,
  REDIS,
  tooOldMessage,
  type ServiceKind,
} from './shared.ts';

/**
 * 找本机安装的 PostgreSQL / Redis 程序。先查 PATH，再查各系统的常见安装位置：
 * 有的安装方式默认不把程序放进 PATH（Homebrew 带版本号的 postgresql@18、Debian/Ubuntu 的 postgresql 包、
 * Windows 的 EDB 安装包），学习者装好了却「找不到」，所以这些位置要单独查。
 */

export interface LocalInstall {
  /** 程序所在目录 */
  dir: string;
  version: string;
  /** 用到的程序的完整路径：postgres 有 initdb、postgres；redis 有 redis-server */
  programs: Record<string, string>;
}

export interface LocateResult {
  /** 第一个版本够用的安装 */
  found?: LocalInstall;
  /** 版本太低、没有采用的安装 */
  tooOld: LocalInstall[];
  /** 找过的目录（去重后），写进报错 */
  searched: string[];
}

export interface LocateOptions {
  env?: NodeJS.ProcessEnv;
  /** 常见安装位置，默认按当前系统；测试里换成空数组，只看 PATH */
  commonDirs?: readonly string[];
  platform?: NodeJS.Platform;
}

const PROGRAMS: Record<ServiceKind, readonly string[]> = {
  postgres: ['initdb', 'postgres'],
  redis: ['redis-server'],
};

function subdirs(parent: string, pattern: RegExp): string[] {
  try {
    return readdirSync(parent)
      .filter((name) => pattern.test(name))
      .sort((a, b) => compareVersions(extractVersion(b) ?? '0', extractVersion(a) ?? '0'))
      .map((name) => join(parent, name));
  } catch {
    return [];
  }
}

/** 各系统的常见安装位置，版本号大的排前面 */
export function commonDirsFor(
  kind: ServiceKind,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): string[] {
  const brewPrefixes = ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew'];
  if (kind === 'redis') {
    if (platform === 'win32') return [];
    return [
      ...brewPrefixes.map((prefix) => join(prefix, 'opt', 'redis', 'bin')),
      ...brewPrefixes.map((prefix) => join(prefix, 'bin')),
      '/usr/bin',
      '/usr/local/bin',
      '/snap/bin',
    ];
  }
  if (platform === 'win32') {
    const programFiles = [env['ProgramFiles'], env['ProgramW6432'], 'C:\\Program Files'].filter(
      (dir): dir is string => dir !== undefined && dir !== '',
    );
    return programFiles.flatMap((root) =>
      subdirs(join(root, 'PostgreSQL'), /^\d+/).map((dir) => join(dir, 'bin')),
    );
  }
  const dirs: string[] = [];
  // Homebrew：带版本号的 postgresql@N 是 keg-only，默认不链接进 PATH
  for (const prefix of brewPrefixes) {
    dirs.push(
      ...subdirs(join(prefix, 'opt'), /^postgresql(@\d+)?$/).map((dir) => join(dir, 'bin')),
    );
  }
  if (platform === 'darwin') {
    // Postgres.app 和 EDB 安装包
    dirs.push('/Applications/Postgres.app/Contents/Versions/latest/bin');
    dirs.push(
      ...subdirs('/Applications/Postgres.app/Contents/Versions', /^\d+/).map((dir) =>
        join(dir, 'bin'),
      ),
    );
    dirs.push(...subdirs('/Library/PostgreSQL', /^\d+/).map((dir) => join(dir, 'bin')));
  } else {
    // Debian / Ubuntu 的 postgresql 包；RHEL 系的 PGDG 包
    dirs.push(...subdirs('/usr/lib/postgresql', /^\d+/).map((dir) => join(dir, 'bin')));
    dirs.push(...subdirs('/usr', /^pgsql-\d+/).map((dir) => join(dir, 'bin')));
  }
  return dirs;
}

function programPath(dir: string, name: string, platform: NodeJS.Platform): string | undefined {
  const candidates = platform === 'win32' ? [`${name}.exe`, name] : [name];
  for (const file of candidates) {
    const path = join(dir, file);
    if (existsSync(path)) return path;
  }
  return undefined;
}

function readVersion(kind: ServiceKind, program: string): string | undefined {
  const result = spawnSync(program, ['--version'], {
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  });
  if (result.error !== undefined || result.status !== 0) return undefined;
  const output = `${result.stdout}\n${result.stderr}`;
  // redis-server --version：Redis server v=8.10.3 sha=…；postgres --version：postgres (PostgreSQL) 18.6
  if (kind === 'redis') return /v=(\d+(?:\.\d+)*)/.exec(output)?.[1] ?? extractVersion(output);
  return extractVersion(output.replace(/^[^)]*\)/, ''));
}

export function locate(kind: ServiceKind, options: LocateOptions = {}): LocateResult {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const spec = kind === 'postgres' ? POSTGRES : REDIS;
  const pathDirs = (env['PATH'] ?? env['Path'] ?? '').split(delimiter).filter((dir) => dir !== '');
  // MLL_SERVICES_COMMON_DIRS：替换常见安装位置（按 PATH 的分隔符分开，空字符串表示不查）。
  // 用来模拟「本机没装某个程序」的环境，如在开发机上复现 CI 运行器（只有 PostgreSQL、没有 Redis）
  const override = env['MLL_SERVICES_COMMON_DIRS'];
  const common =
    options.commonDirs ??
    (override === undefined
      ? commonDirsFor(kind, platform, env)
      : override.split(delimiter).filter((dir) => dir !== ''));
  const dirs = [...pathDirs, ...common];

  const result: LocateResult = { tooOld: [], searched: [] };
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (result.searched.includes(dir)) continue;
    result.searched.push(dir);
    const programs: Record<string, string> = {};
    for (const name of PROGRAMS[kind]) {
      const path = programPath(dir, name, platform);
      if (path !== undefined) programs[name] = path;
    }
    const main = programs[kind === 'postgres' ? 'postgres' : 'redis-server'];
    if (main === undefined || Object.keys(programs).length < PROGRAMS[kind].length) continue;
    // 同一套程序经由符号链接出现在几个目录里（/opt/homebrew/bin 和 opt/postgresql@18/bin），只看一次
    let real = main;
    try {
      real = realpathSync(main);
    } catch {
      // 读不了真实路径时按原路径算
    }
    if (seen.has(real)) continue;
    seen.add(real);
    const version = readVersion(kind, main);
    if (version === undefined) continue;
    const install = { dir, version, programs };
    if (compareVersions(version, spec.minVersion) < 0) {
      result.tooOld.push(install);
      continue;
    }
    result.found = install;
    break;
  }
  return result;
}

/** 本机这一条来源没用上的原因，写进报错 */
export function describeLocateMiss(kind: ServiceKind, result: LocateResult): string {
  const spec = kind === 'postgres' ? POSTGRES : REDIS;
  const names = PROGRAMS[kind].join('、');
  if (result.tooOld.length > 0) {
    return result.tooOld
      .map((install) => `${install.dir} 里的${tooOldMessage(spec, install.version)}`)
      .join('；');
  }
  const common =
    kind === 'postgres'
      ? 'Homebrew 的 opt/postgresql@<版本>/bin、Postgres.app、/usr/lib/postgresql/<版本>/bin、C:\\Program Files\\PostgreSQL\\<版本>\\bin'
      : 'Homebrew 的 bin 目录、/usr/bin、/usr/local/bin';
  return `PATH 和常见安装位置（${common}）都没有找到 ${names}，一共查了 ${result.searched.length} 个目录`;
}
