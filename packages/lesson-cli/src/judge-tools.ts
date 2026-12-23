import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'cross-spawn';
import type { JudgeReport } from './reporters/report.ts';
import { JudgeEnvironmentError, type CaseResult } from './reporters/types.ts';

/** Go、Java 判题适配器共用的部分：临时副本、运行命令、写报告、显示路径。 */

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** 依赖和构建产物不带进判题副本 */
const OMIT = new Set(['.git', 'node_modules', 'target', 'vendor', '.idea', '.vscode']);

export interface JudgeArgs {
  target: string;
  /** Java 的 --project-tests 模式没有判题目录 */
  tests: string | undefined;
  reportPath: string;
  /** 三个路径之后的选项，如 --race、--case-timeout 10 */
  options: Map<string, string>;
}

/** 解析「{target} {tests} {report} [选项…]」。flags 是不带值的选项，valued 是后面跟一个值的选项。 */
export function parseJudgeArgs(
  argv: readonly string[],
  flags: readonly string[],
  valued: readonly string[],
): JudgeArgs {
  const [target, tests, report, ...rest] = argv;
  if (!target || !tests || !report) {
    throw new JudgeEnvironmentError(
      'lesson.json 的判题命令要依次给出 {target}、{tests} 和 {report}',
    );
  }
  const options = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 1) {
    const name = rest[index]!;
    if (flags.includes(name)) options.set(name, '');
    else if (valued.includes(name) && rest[index + 1] !== undefined) {
      options.set(name, rest[(index += 1)]!);
    } else {
      throw new JudgeEnvironmentError(
        `lesson.json 的判题命令里有不认识的选项「${name}」，可用：${[...flags, ...valued].join('、')}`,
      );
    }
  }
  return {
    target: realpathSync(target),
    tests: tests === '--project-tests' ? undefined : realpathSync(tests),
    reportPath: resolve(report),
    options,
  };
}

/** 读取以秒为单位的选项，换成毫秒。 */
export function secondsOption(args: JudgeArgs, name: string, fallbackMs: number): number {
  const text = args.options.get(name);
  if (text === undefined) return fallbackMs;
  const seconds = Number(text);
  if (!(seconds > 0)) throw new JudgeEnvironmentError(`${name} 后面应为秒数，实际是「${text}」`);
  return Math.round(seconds * 1000);
}

/** 临时目录放在报告旁边：判题超时或 Ctrl+C 后，外层命令会连同报告目录一起删掉。 */
export function withRunDir<T>(reportPath: string, run: (runDir: string) => Promise<T>): Promise<T> {
  const runDir = realpathSync(mkdtempSync(join(dirname(reportPath), 'judge-')));
  return run(runDir).finally(() => rmSync(runDir, { recursive: true, force: true }));
}

/** 复制目录，只带普通文件和目录；keep 返回 false 的文件不复制。 */
export function copyTree(
  source: string,
  destination: string,
  keep: (relativePath: string) => boolean = () => true,
): void {
  cpSync(source, destination, {
    recursive: true,
    filter(path) {
      if (path === source) return true;
      if (OMIT.has(basename(path))) return false;
      const entry = lstatSync(path);
      return entry.isDirectory() || (entry.isFile() && keep(slashes(relative(source, path))));
    },
  });
}

/** 列出目录里全部文件，相对路径用 / 分隔。 */
export function listFiles(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`)
      : entry.isFile()
        ? [`${prefix}${entry.name}`]
        : [],
  );
}

export function slashes(path: string): string {
  return path.split(sep).join('/');
}

/**
 * 说明里显示练习文件时用的前缀，如 workspace/10.4/：从仓库根目录能直接打开。
 * 不在仓库里的目录（单测的临时目录）不加前缀。
 */
export function displayPrefix(target: string): string {
  const path = slashes(relative(realpathSync(REPO_ROOT), target));
  return path === '' || path.startsWith('..') || /^[A-Za-z]:/.test(path) ? '' : `${path}/`;
}

/** 用例默认只保留的输出量：开头说明出了什么事，结尾说明怎么结束的 */
const HEAD_LIMIT = 512 * 1024;
const TAIL_LIMIT = 512 * 1024;

/** 收集输出，太多时只留开头和结尾，死循环里不停打印也不会占满内存。 */
class BoundedOutput {
  private head: Buffer[] = [];
  private headSize = 0;
  private tail: Buffer[] = [];
  private tailSize = 0;
  private omitted = false;

  push(chunk: Buffer): void {
    if (this.headSize < HEAD_LIMIT) {
      this.head.push(chunk);
      this.headSize += chunk.length;
      return;
    }
    this.tail.push(chunk);
    this.tailSize += chunk.length;
    while (this.tailSize - this.tail[0]!.length > TAIL_LIMIT) {
      this.tailSize -= this.tail.shift()!.length;
      this.omitted = true;
    }
  }

  toString(): string {
    const parts = this.omitted
      ? [...this.head, Buffer.from('\n……（中间的输出太多，已省略）\n'), ...this.tail]
      : [...this.head, ...this.tail];
    return Buffer.concat(parts).toString('utf8');
  }
}

export interface CommandResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** 标准输出和标准错误按到达顺序合在一起 */
  output: string;
  /** 到 timeoutMs 还没结束，被强制结束 */
  killed: boolean;
}

export async function runCommand(
  command: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<CommandResult> {
  const [file, ...args] = command;
  const child = spawn(file!, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = new BoundedOutput();
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk));
  let killed = false;
  const timer =
    options.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          killed = true;
          child.kill('SIGKILL');
        }, options.timeoutMs);
  const exit = await new Promise<Pick<CommandResult, 'code' | 'signal'>>((done, reject) => {
    child.once('error', (error: NodeJS.ErrnoException) =>
      reject(
        new JudgeEnvironmentError(
          error.code === 'ENOENT'
            ? `没有找到 ${file} 命令，先运行 pnpm lesson doctor 检查工具链。`
            : `无法启动 ${file}：${error.message}`,
        ),
      ),
    );
    child.once('exit', (code, signal) => {
      // 被测代码启动的后代进程可能还占着管道，不无限等，由外层命令清理整棵进程树
      const drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        done({ code, signal });
      }, 500);
      child.once('close', () => {
        clearTimeout(drain);
        done({ code, signal });
      });
    });
  }).finally(() => clearTimeout(timer));
  return { ...exit, output: output.toString(), killed };
}

/**
 * 下载依赖这类准备工作不计入判题限时：期间保留 LESSON_PREPARE_FILE 指向的文件，
 * 外层命令看到它就暂停计时，并把内容显示给学习者。
 */
export async function preparing<T>(notice: string, run: () => Promise<T>): Promise<T> {
  const file = process.env.LESSON_PREPARE_FILE;
  if (file === undefined) return run();
  writeFileSync(`${file}.tmp`, notice);
  renameSync(`${file}.tmp`, file);
  try {
    return await run();
  } finally {
    rmSync(file, { force: true });
  }
}

export function looksLikeNetworkFailure(output: string): boolean {
  return /dial tcp|proxyconnect|i\/o timeout|no such host|TLS handshake|connection refused|Connection refused|Connect timed out|Read timed out|Connection reset|Unknown host|UnknownHostException|Temporary failure in name resolution|No route to host|Network is unreachable|Could not transfer|status code: [45]\d\d/.test(
    output,
  );
}

/** 代码没能编译、判题没能开始时的结果：一条说明，其余要求都标成没验证。 */
export function loadFailure(
  details: Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'>,
  requirements: readonly string[],
): CaseResult[] {
  return [
    { name: '判题测试没能运行', passed: false, loadFailed: true, ...details },
    ...requirements.map((name) => ({ name, passed: false, skipped: true })),
  ];
}

/** 适配器的入口：写出报告并设置退出码。环境问题也写进报告，由外层命令按环境问题显示。 */
export async function runAdapter(
  argv: readonly string[],
  parse: (argv: readonly string[]) => JudgeArgs,
  judge: (args: JudgeArgs) => Promise<JudgeReport>,
): Promise<void> {
  // 第三个参数就是报告路径；连它都没有时无处可写，直接报到标准错误
  const reportPath = argv[2];
  let report: JudgeReport;
  try {
    report = await judge(parse(argv));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (!(error instanceof JudgeEnvironmentError)) process.stderr.write(`${String(error)}\n`);
    report = { results: [], environment: reason };
  }
  if (reportPath === undefined) {
    process.stderr.write(`${report.environment ?? '没有给出报告路径'}\n`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(reportPath, JSON.stringify(report));
  process.exitCode =
    report.environment === undefined && report.results.every((result) => result.passed) ? 0 : 1;
}

export function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

/** 练习里学习者写的源码，相对路径 → 内容。 */
export interface LearnerSources {
  files: ReadonlyMap<string, string>;
  /** 和起始代码完全一样的文件。错误报在这里时，要改的是它用到的别的文件 */
  untouched: ReadonlySet<string>;
  /** 编译的是学习者自己写的测试：错误报在测试文件里时，要改的就是它 */
  ownTests?: boolean;
}

/** 起始代码在判题目录的旁边。判的就是起始代码时没有「别的文件」可指，untouched 是空的。 */
export function readSources(
  target: string,
  tests: string | undefined,
  wanted: (file: string) => boolean,
): LearnerSources {
  const files = new Map(
    listFiles(target)
      .filter(wanted)
      .map((file) => [file, readText(join(target, file))]),
  );
  const same = [...files].flatMap(([file, text]) => {
    if (tests === undefined) return [];
    const original = join(dirname(tests), 'starter', file);
    return existsSync(original) && readText(original) === text ? [file] : [];
  });
  return { files, untouched: new Set(same.length === files.size ? [] : same) };
}
