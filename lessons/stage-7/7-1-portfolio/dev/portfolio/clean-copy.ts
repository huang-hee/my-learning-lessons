import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** 体积大、别人那里一定没有的目录，不参加复制 */
const SKIPPED = new Set(['.git', 'node_modules', '.venv', 'target', '__pycache__']);

export interface CleanCopy {
  /** 只有会提交的文件，依赖链接回原来的目录 */
  dir: string;
  files: string[];
  /** 本该忽略、却会被提交的名字 */
  notIgnored: string[];
  remove(): void;
}

/** 不读使用者自己的 git 配置：全局忽略规则只在他的电脑上有 */
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
};

/** 相当于把仓库推送出去、别人再克隆下来：没有提交的文件在副本里不存在 */
export function cleanCopy(source: string): CleanCopy {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'mll-portfolio-'));
  const staging = join(root, 'staging');
  const dir = join(root, 'clone');
  const remove = () => rmSync(root, { recursive: true, force: true });
  try {
    cpSync(source, staging, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (path) => path === source || !SKIPPED.has(basename(path)),
    });
    // 放两个探针，看 .gitignore 挡不挡得住
    mkdirSync(join(staging, 'node_modules'));
    writeFileSync(join(staging, 'node_modules', 'probe.txt'), '');
    if (!existsSync(join(staging, '.env'))) writeFileSync(join(staging, '.env'), '');

    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
        cwd: staging,
        env: GIT_ENV,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    git('init', '--quiet');
    git('add', '--all');
    const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
    const notIgnored = ['node_modules', '.env'].filter((name) =>
      tracked.some((file) => file === name || file.startsWith(`${name}/`)),
    );
    const files = tracked.filter((file) => !file.startsWith('node_modules/') && file !== '.env');
    mkdirSync(dir);
    for (const file of files) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      cpSync(join(staging, file), join(dir, file), { verbatimSymlinks: true });
    }
    const modules = join(source, 'node_modules');
    if (existsSync(modules)) {
      symlinkSync(realpathSync(modules), join(dir, 'node_modules'), 'junction');
    }
    return { dir, files, notIgnored, remove };
  } catch (error) {
    remove();
    throw error;
  }
}
