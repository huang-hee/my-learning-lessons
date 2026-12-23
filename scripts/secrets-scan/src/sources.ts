import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { decodeText, scanText, type Finding, type ScanOptions } from './scan.ts';

/** 放行清单，放在仓库根目录、随仓库提交。它自己不扫：里面就是规则名和哈希。 */
export const ALLOWLIST_FILE = '.secrets-scan-allowlist';

/** 超过这个大小的文件不读进内存，但要报出来，不能悄悄跳过。 */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** git 命令失败：扫描结果不完整，不能当作「没有发现密钥」。 */
export class GitError extends Error {}

// 中文等非 ASCII 路径原样输出，不转义成 "\346\226\207" 这种形式
const GIT_CONFIG = ['-c', 'core.quotepath=false'];

function git(repoRoot: string, args: string[]): string {
  const result = spawnSync('git', [...GIT_CONFIG, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error !== undefined || result.status !== 0) {
    const reason = result.error?.message ?? result.stderr.trim();
    throw new GitError(`git ${args[0]} 失败：${reason}`);
  }
  return result.stdout;
}

/** 是 git 仓库时返回 undefined，否则返回原因（如 safe.directory 拦截），原因要告诉使用者。 */
export function gitRepositoryProblem(repoRoot: string): string | undefined {
  try {
    return git(repoRoot, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'
      ? undefined
      : '不在 git 仓库的工作区里';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function scanOptions(file: string): ScanOptions {
  return { markdown: /\.mdx?$/i.test(file), json: /\.jsonc?$/i.test(file) };
}

/**
 * 仓库里会被提交的文件：已跟踪的，加上未跟踪但没被 .gitignore 忽略的。
 * 被忽略的文件（.env、node_modules、workspace/）本来就不进仓库，不扫。
 */
export function listRepositoryFiles(repoRoot: string): string[] {
  const stdout = git(repoRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(stdout.split('\0').filter((file) => file !== ''))].sort();
}

export interface FileScan {
  scanned: number;
  findings: Finding[];
  /** 太大没有扫描的文件 */
  tooLarge: string[];
}

export function scanFiles(repoRoot: string, files: readonly string[]): FileScan {
  const result: FileScan = { scanned: 0, findings: [], tooLarge: [] };
  for (const file of files) {
    if (file === ALLOWLIST_FILE) continue;
    const path = join(repoRoot, file);
    let size: number;
    try {
      // 用 lstat 不跟随符号链接：链接在仓库里存的只是目标路径，跟过去会扫到仓库外的文件
      const stat = lstatSync(path);
      if (!stat.isFile()) continue;
      size = stat.size;
    } catch {
      continue; // 已删除但还没提交删除的文件
    }
    if (size > MAX_FILE_BYTES) {
      result.tooLarge.push(file);
      continue;
    }
    const text = decodeText(readFileSync(path));
    if (text === undefined) continue; // 二进制文件
    result.scanned += 1;
    result.findings.push(...scanText(text, file, 1, scanOptions(file)));
  }
  return result;
}

/**
 * 扫描全部提交记录里新增的行：密钥被提交过，即使后来删掉，也还留在历史里。
 * 逐行读取 git log 的输出，历史再长也不会撑爆内存；合并提交也按各个父提交展开（-m），
 * 解决冲突时写进去的内容同样会被扫到。返回 undefined 表示还没有任何提交。
 */
export async function scanHistory(
  repoRoot: string,
): Promise<{ commits: number; findings: Finding[] } | undefined> {
  // 没有任何提交时 rev-list --all 也会成功并输出 0；失败说明 git 本身出了问题，由 git() 抛出
  const commits = Number(git(repoRoot, ['rev-list', '--all', '--count']).trim());
  if (commits === 0) return undefined;

  const child = spawn(
    'git',
    [
      ...GIT_CONFIG,
      'log',
      '--all',
      '-p',
      '-m',
      '--no-color',
      '--no-ext-diff',
      '--unified=0',
      '--format=commit %H',
    ],
    { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });

  const findings = new Map<string, Finding>();
  let commit = '';
  let file = '';
  // 差异的文件头（diff --git 到第一个 @@ 之间）里，「+++ 」才是文件名；进了 @@ 之后，
  // 以「++」开头的新增行（内容本身以 + 开头）也是内容，不能当成文件头
  let inHeader = false;
  // 连续的新增行攒成一块再扫，名字和值被折成两行时也能认出来
  let block: string[] = [];
  let blockStart = 0;
  let nextLine = 0;
  const flush = () => {
    if (block.length === 0) return;
    const location = `${commit}:${file}`;
    for (const finding of scanText(block.join('\n'), location, blockStart, scanOptions(file))) {
      // -m 会对每个父提交各输出一遍合并提交的差异，同一处只报一次
      findings.set(`${finding.line}:${allowlistEntry(finding)}`, finding);
    }
    block = [];
  };
  for await (const text of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (text.startsWith('commit ')) {
      flush();
      commit = text.slice(7, 19);
      inHeader = false;
    } else if (text.startsWith('diff --git ')) {
      flush();
      inHeader = true;
    } else if (inHeader && text.startsWith('+++ ')) {
      file = text.startsWith('+++ b/') ? text.slice(6) : text.slice(4);
    } else if (text.startsWith('@@')) {
      flush();
      inHeader = false;
      nextLine = Number(/\+(\d+)/.exec(text)?.[1] ?? 0);
    } else if (!inHeader && text.startsWith('+')) {
      if (block.length === 0) blockStart = nextLine;
      block.push(text.slice(1));
      nextLine += 1;
    } else {
      flush();
    }
  }
  flush();

  const code = await exited;
  if (code !== 0) throw new GitError(`git log 失败：${stderr.trim() || `退出码 ${code}`}`);
  return { commits, findings: [...findings.values()] };
}

/**
 * 放行清单里一条的写法，后面空格隔开写原因：
 * - 仓库文件里的：路径:规则:值的哈希。给写不了行内标记的文件用，如 cases.json
 * - 提交记录里的：提交号:路径:规则:值的哈希
 */
export function allowlistEntry(finding: Finding): string {
  return `${finding.location}:${finding.rule.id}:${finding.fingerprint}`;
}

/**
 * 不带提交号的条目说的是「这个文件里的这个值不是密钥」，对哪个提交都成立，所以也放行提交记录里的同一处；
 * 带提交号的只放行那一个提交。
 */
export function isAllowed(finding: Finding, { entries }: Allowlist): boolean {
  const entry = allowlistEntry(finding);
  return entries.has(entry) || entries.has(entry.replace(/^[0-9a-f]{12}:/, ''));
}

export interface Allowlist {
  entries: Set<string>;
  /** 没写原因等格式问题，扫描要因此失败 */
  problems: string[];
}

/**
 * 读取放行清单。每行一条：`路径:规则:值的哈希 原因`，或前面再加 `提交号:`；# 开头是注释。
 * 每条都必须写原因，日后才知道为什么放行。
 */
export function readAllowlist(repoRoot: string): Allowlist {
  const result: Allowlist = { entries: new Set(), problems: [] };
  const path = join(repoRoot, ALLOWLIST_FILE);
  if (!existsSync(path)) return result;
  readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) return;
      const [entry = '', ...reason] = line.split(/\s+/);
      if (reason.join('').trim() === '') {
        result.problems.push(`${ALLOWLIST_FILE}:${index + 1} 没有写放行原因`);
        return;
      }
      result.entries.add(entry);
    });
  return result;
}
