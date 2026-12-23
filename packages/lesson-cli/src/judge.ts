import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Output } from './context.ts';
import { ExitCode, type ExitCodeValue } from './exit-codes.ts';
import type { LessonLocation } from './lessons.ts';
import { withLocalNoProxy } from './no-proxy.ts';
import { fillPlaceholders } from './placeholders.ts';
import { MissingBinError, withLessonBin, withoutPnpmExec } from './command.ts';
import { OutputTail, spawnManaged } from './process.ts';
import { isolatedPythonBytecode } from './python-bytecode.ts';
import {
  environmentProblem,
  isPortProblem,
  KILLED_NOTE,
  killedBySystem,
  stoppedForMemory,
} from './environment.ts';
import {
  findCrash,
  groupByReason,
  groupBySteps,
  SAME_REASON_THRESHOLD,
  type CrashInfo,
  type StepGroup,
} from './judge-view.ts';
import {
  JudgeEnvironmentError,
  reporterAdapters,
  type CaseResult,
  type Unchecked,
} from './reporters/index.ts';
import { readProgress, type Progress } from './progress/index.ts';
import { PROGRESS_ENV } from './progress/write.ts';
import { claimTempDir, releaseTempDir } from './temp-dir.ts';

export const DEFAULT_TEST_TIMEOUT_MS = 120_000;

export type JudgeOutcome =
  | {
      kind: 'completed';
      results: CaseResult[];
      /** 判题命令自己的退出码；结果全部通过但它非 0 时，也算没通过 */
      commandExitCode: number | null;
      output: string;
      /** 用例都跑完、报告也写好了，但进程到总时长还没退出，被强制结束 */
      lingered?: boolean;
      /** 判题适配器给出的提醒，如锁被复制了 */
      notes?: string[];
      /** 课程声明了要做、这台电脑却做不了的检查；这时不能说全部要求都满足 */
      unchecked?: Unchecked;
    }
  /** progress 是被强制结束之前已经有的结果；判题工具还没开始写时，里面是空的 */
  | { kind: 'timeout'; timeoutMs: number; output: string; progress?: Progress }
  /** environment 为 true 时，reason 是判题适配器给出的完整说明，不用再猜原因 */
  | {
      kind: 'no-report';
      reason: string;
      output: string;
      environment?: boolean;
      /** reason 已经说清楚了，不用再猜 */
      explained?: boolean;
      /** 举例时用这门语言的写法 */
      language?: Language;
    }
  | { kind: 'spawn-error'; command: string; reason: string };

export interface JudgeOptions {
  /** 被测代码目录 */
  targetDir: string;
  env: NodeJS.ProcessEnv;
  /** 覆盖 lesson.json 的总超时，供测试使用 */
  timeoutMs?: number;
  /** 判题开始下载依赖等准备工作时的提示 */
  onNotice?: (text: string) => void;
}

type Language = LessonLocation['meta']['language'];

/** 下载依赖不计入判题限时，但也不能无限等下去 */
const MAX_PREPARE_MS = 10 * 60_000;
const TICK_MS = 200;
const VITEST_PROGRESS = fileURLToPath(new URL('./progress/vitest-reporter.ts', import.meta.url));

/** 直接运行 Vitest 的课加一个报告器，边跑边记下结果；其他判题工具自己记 */
function withProgress(command: readonly string[]): readonly string[] {
  const at = command.indexOf('vitest');
  return at !== -1 && command[at + 1] === 'run'
    ? [...command, `--reporter=${VITEST_PROGRESS}`]
    : command;
}

/**
 * 对指定目录跑一节课的判题命令，把报告转成统一结果。
 * 端口被占、连到了别的程序这类偶然的环境问题，换一个端口多半就好，自动再判一次。
 */
export async function judge(
  location: LessonLocation,
  options: JudgeOptions,
): Promise<JudgeOutcome> {
  const first = await judgeOnce(location, options);
  return first.retry ? (await judgeOnce(location, options)).outcome : first.outcome;
}

/** 判题命令的输出不直接给学习者看：先收起来，只有出错或 --verbose 时才展示。 */
async function judgeOnce(
  location: LessonLocation,
  options: JudgeOptions,
): Promise<{ outcome: JudgeOutcome; retry: boolean }> {
  const noteDir = claimTempDir('lesson-note-');
  const notePath = join(noteDir, 'environment');
  const started = performance.now();
  try {
    const outcome = await runJudge(location, options, notePath);
    const note = readIfExists(notePath);
    const timeoutMs = options.timeoutMs ?? location.meta.test.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;
    const portTaken =
      outcome.kind === 'no-report' && outcome.environment === true && isPortProblem(outcome.reason);
    return {
      outcome:
        note === undefined
          ? outcome
          : {
              kind: 'no-report',
              reason: `${note.trim()}\n这不是练习代码的问题，重新运行一次判题。`,
              output: 'output' in outcome ? outcome.output : '',
              environment: true,
            },
      // 慢的课再判一遍要等很久，让使用者自己决定
      retry: (note !== undefined || portTaken) && performance.now() - started < timeoutMs / 2,
    };
  } finally {
    releaseTempDir(noteDir);
  }
}

async function runJudge(
  location: LessonLocation,
  options: JudgeOptions,
  notePath: string,
): Promise<JudgeOutcome> {
  const { meta, lessonDir, testsDir } = location;
  const reportDir = claimTempDir('lesson-report-');
  const reportPath = join(reportDir, meta.test.reporter === 'junit' ? 'report.xml' : 'report.json');
  // 适配器在下载依赖期间保留这个文件，内容是给学习者的提示
  const preparePath = join(reportDir, 'preparing');
  const progressPath = join(reportDir, 'progress.jsonl');
  const command = fillPlaceholders(meta.test.command, {
    lesson: lessonDir,
    target: options.targetDir,
    tests: testsDir,
    report: reportPath,
  });
  const timeoutMs = options.timeoutMs ?? meta.test.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;

  try {
    const tail = new OutputTail();
    const child = spawnManaged(withoutPnpmExec(withProgress(command), lessonDir), {
      cwd: lessonDir,
      env: {
        ...withLocalNoProxy(withLessonBin(options.env, lessonDir)),
        ...(meta.language === 'python' ? isolatedPythonBytecode(reportDir) : {}),
        // 终端里给自己的 pytest 设的参数和插件会少判几条，不带进判题
        PYTEST_ADDOPTS: undefined,
        PYTEST_PLUGINS: undefined,
        LESSON_TARGET: options.targetDir,
        LESSON_PREPARE_FILE: preparePath,
        LESSON_TIMEOUT_MS: String(timeoutMs),
        // 判题代码发现问题出在这台电脑上时，把说明写进这个文件，整次判题就没有结论，不算没满足要求
        MLL_JUDGE_ENVIRONMENT: notePath,
        // 用例的结果边跑边写进这个文件，判题超时时从这里读
        [PROGRESS_ENV]: progressPath,
        // 报告里的错误信息不要带终端颜色码
        NO_COLOR: '1',
        FORCE_COLOR: '0',
      },
      output: 'pipe',
    });
    child.child.stdout?.on('data', (chunk: Buffer) => tail.push(chunk));
    child.child.stderr?.on('data', (chunk: Buffer) => tail.push(chunk));

    let timedOut = false;
    let stoppedAt = 0;
    let judgingMs = 0;
    let preparingMs = 0;
    let last = performance.now();
    const timer = setInterval(
      () => {
        const now = performance.now();
        const notice = readIfExists(preparePath);
        if (notice === undefined) judgingMs += now - last;
        else {
          if (preparingMs === 0) options.onNotice?.(notice);
          preparingMs += now - last;
        }
        last = now;
        if (judgingMs < timeoutMs && preparingMs < MAX_PREPARE_MS) return;
        clearInterval(timer);
        timedOut = true;
        stoppedAt = Date.now();
        void child.kill();
      },
      Math.min(TICK_MS, timeoutMs),
    );
    const exit = await child.exited;
    clearInterval(timer);
    // 判题命令退出后，它启动的后代进程（如测试里没关掉的服务器）也一并结束
    await child.kill();

    if (exit.error !== undefined) {
      const reason =
        (exit.error as NodeJS.ErrnoException).code === 'ENOENT'
          ? '没有找到这个程序'
          : exit.error.message;
      return { kind: 'spawn-error', command: command[0]!, reason };
    }
    const output = tail.toString();
    const report = checkEnvironment(readReport(reportPath, meta.test.reporter), output);
    if (timedOut && judgingMs < timeoutMs) {
      const reason = `下载依赖超过 ${MAX_PREPARE_MS / 60_000} 分钟还没完成，已停止。\n检查网络后重新运行，已经下载好的部分不用再下。`;
      return { kind: 'no-report', reason, output, environment: true };
    }
    if (timedOut) {
      // 报告已经完整写出：用例都跑完了，只是进程没有退出，按报告的结果判，不当作死循环
      return 'results' in report
        ? {
            kind: 'completed',
            ...report,
            commandExitCode: null,
            output,
            lingered: true,
          }
        : { kind: 'timeout', timeoutMs, output, progress: readProgress(progressPath, stoppedAt) };
    }
    if ('reason' in report) {
      return { kind: 'no-report', ...report, output, language: meta.language };
    }
    return { kind: 'completed', ...report, commandExitCode: exit.code, output };
  } catch (error) {
    if (!(error instanceof MissingBinError)) throw error;
    return { kind: 'no-report', reason: error.message, output: '', environment: true };
  } finally {
    releaseTempDir(reportDir);
  }
}

function readIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

type Report =
  | { results: CaseResult[]; notes?: string[]; unchecked?: Unchecked }
  | { reason: string; environment?: boolean; explained?: boolean };

/**
 * 有用例没跑到，而且测试工具的输出说明是电脑的问题时，整次判题都没有结论。
 * 用例跑到了、只是没通过时，只认整台电脑才会有的问题。
 */
function checkEnvironment(report: Report, output: string): Report {
  if (!('results' in report)) {
    if (report.environment === true) return report;
    const problem = environmentProblem(output);
    if (problem !== undefined) return { reason: problem, environment: true };
    const memory = stoppedForMemory(output);
    if (memory !== undefined) return { reason: memory, explained: true };
    return killedBySystem(output) ? { reason: KILLED_NOTE, explained: true } : report;
  }
  const textOf = (results: CaseResult[]): string =>
    results
      .flatMap(({ message, actual, stack }) => [message, actual, stack])
      .filter((part) => part !== undefined)
      .join('\n');
  const failed = report.results.filter((result) => !result.passed);
  const notRun = failed.filter((result) => result.skipped === true || result.loadFailed === true);
  const problem =
    (notRun.length === 0 ? undefined : environmentProblem(`${textOf(notRun)}\n${output}`)) ??
    environmentProblem(textOf(failed), { systemWide: true });
  return problem === undefined ? report : { reason: problem, environment: true };
}

function readReport(
  reportPath: string,
  reporter: LessonLocation['meta']['test']['reporter'],
): Report {
  if (!existsSync(reportPath)) return { reason: '测试工具没有写出判题报告' };
  const adapter = reporterAdapters[reporter];
  let results: CaseResult[];
  let notes: string[];
  let unchecked: Unchecked | undefined;
  try {
    results = adapter.read(reportPath);
    notes = adapter.notes?.(reportPath) ?? [];
    unchecked = adapter.unchecked?.(reportPath);
  } catch (error) {
    if (error instanceof JudgeEnvironmentError) return { reason: error.message, environment: true };
    return {
      reason: `判题报告无法解析：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (results.length === 0) return { reason: '没有找到任何判题用例' };
  return {
    results,
    ...(notes.length === 0 ? {} : { notes }),
    ...(unchecked === undefined ? {} : { unchecked }),
  };
}

function passedText(
  outcome: Completed,
  {
    total,
    counts,
    unchecked,
    unsupported,
  }: {
    total: number;
    counts: string;
    unchecked: readonly CaseResult[];
    unsupported: readonly CaseResult[];
  },
  out: Output,
): string {
  if (outcome.unchecked !== undefined) {
    return out.paint('warning', `除${outcome.unchecked.what}外都通过了：${counts}。`);
  }
  // 有要求没有检验时不能说全部满足
  if (unchecked.length > 0) return out.paint('warning', `检验了的都满足：${counts}。`);
  if (unsupported.length === 0) return out.paint('success', `全部 ${total} 条要求都满足了。`);
  return out.paint(
    'success',
    `检查了的 ${total} 条要求都满足了，另有 ${unsupported.length} 条这个系统上不检查。`,
  );
}

/** 每条要求在这个系统上都不检查：说不出代码对不对 */
function nothingChecked(outcome: JudgeOutcome): boolean {
  return (
    outcome.kind === 'completed' &&
    outcome.results.every((result) => result.unsupported !== undefined)
  );
}

/** 没有没满足的要求。有一项检查做不了时也算通过，学习者没有可改的，见 outcome.unchecked */
export function isPassed(outcome: JudgeOutcome): boolean {
  return (
    outcome.kind === 'completed' &&
    // 被强制结束的进程没有正常的退出码，只看报告
    (outcome.commandExitCode === 0 || outcome.lingered === true) &&
    outcome.results.every((result) => result.passed) &&
    !nothingChecked(outcome)
  );
}

/** 跑到的要求都满足，只是有几条没有跑到：说不出代码对不对 */
function hasNoVerdict(outcome: JudgeOutcome): boolean {
  if (outcome.kind !== 'completed') return false;
  if (nothingChecked(outcome)) return true;
  const failed = outcome.results.filter((result) => !result.passed);
  return failed.length > 0 && failed.every(isNotRun);
}

export function judgeExitCode(outcome: JudgeOutcome): ExitCodeValue {
  switch (outcome.kind) {
    case 'completed':
      if (isPassed(outcome)) return ExitCode.ok;
      return hasNoVerdict(outcome) ? ExitCode.environment : ExitCode.failed;
    case 'timeout':
      return ExitCode.timeout;
    case 'no-report':
    case 'spawn-error':
      return ExitCode.environment;
  }
}

export interface FormatOptions {
  verbose: boolean;
  /** 通过或没通过后建议的下一条命令 */
  retryCommand: string;
  /** 全部通过后可以对照的参考答案位置 */
  solutionHint?: string;
  /** 用来在错误输出里找出学习者代码的出错位置；不给时不显示位置 */
  dirs?: { lessonDir: string; targetDir: string; repoRoot: string };
}

const EXIT_CALLS: Partial<Record<Language, string>> = {
  typescript: 'process.exit',
  python: 'os._exit',
  go: 'os.Exit',
  rust: 'std::process::exit',
  java: 'System.exit',
};

function exitExample(language: Language | undefined): string {
  const call = language === undefined ? undefined : EXIT_CALLS[language];
  return call === undefined ? '' : `，比如调用了 ${call}`;
}

const OUTPUT_PREVIEW_LINES = 60;

function lastLines(text: string, count: number): string[] {
  const lines = text.trimEnd().split('\n');
  return lines.length > count ? ['……（前面的输出已省略）', ...lines.slice(-count)] : lines;
}

function indent(text: string, prefix: string): string[] {
  return text.split('\n').map((line) => `${prefix}${line}`);
}

/**
 * 把判题结果写给学习者看，让人只看输出就知道现在该做什么。顺序固定：
 * 判题测试没能运行的说明 → 代码一运行就出错的说明 → 要求（分步的课程先给各步进度，只展开第一个没完成的步骤）
 * → 没满足的原因（相同的只显示一次）→ 结论 → （--verbose）全部要求、堆栈和原始输出。
 */
export function printJudgeOutcome(
  outcome: JudgeOutcome,
  out: Output,
  options: FormatOptions,
): void {
  if (outcome.kind === 'spawn-error') {
    out.log(out.paint('failure', `无法启动判题命令「${outcome.command}」：${outcome.reason}。`));
    out.log('先运行 pnpm lesson doctor 检查工具链。');
    return;
  }

  if (outcome.kind === 'timeout') {
    out.log(
      out.paint(
        'failure',
        `判题超过 ${Math.round(outcome.timeoutMs / 1000)} 秒还没结束，已强制结束。`,
      ),
    );
    const { progress } = outcome;
    if (progress?.phase !== undefined) out.log(`停在「${progress.phase}」这一步，还没有开始判。`);
    for (const { name, index, elapsedMs } of progress?.stuck ?? []) {
      const time = elapsedMs === undefined ? '' : `，等了 ${wholeSeconds(elapsedMs)} 秒没有结果`;
      out.log(`卡在第 ${index} 条（一共 ${progress!.results.length} 条）：${name}${time}`);
    }
    out.log(
      progress?.phase === undefined
        ? '常见原因：代码里有死循环、在等一个永远不会来的结果，或者请求没有被中断。'
        : '电脑很忙、第一次编译依赖时会这样，过一会儿再运行一次。',
    );
    if (progress !== undefined && progress.results.length > 0) {
      if (progress.unopenedFiles > 0) {
        out.log(`还有 ${progress.unopenedFiles} 个测试文件没有开始，里面的要求下面没有列出。`);
      }
      out.log('下面是结束之前已经有的结果。');
      out.log();
      printResults(
        {
          kind: 'completed',
          results: progress.results,
          commandExitCode: null,
          output: outcome.output,
        },
        out,
        options,
      );
      return;
    }
    if (options.verbose) printRawOutput(outcome.output, out);
    else out.log(out.paint('muted', '加 --verbose 可以看到测试工具的原始输出。'));
    return;
  }

  if (outcome.kind === 'no-report' && outcome.environment === true) {
    out.log(out.paint('failure', '判题没能跑完，原因不在你的代码：'));
    for (const line of outcome.reason.split('\n')) out.log(`  ${line}`);
    if (options.verbose) printRawOutput(outcome.output, out);
    else out.log(out.paint('muted', '加 --verbose 可以看到测试工具的原始输出。'));
    return;
  }

  if (outcome.kind === 'no-report') {
    if (outcome.explained === true) {
      out.log(out.paint('failure', '判题没能跑完：'));
      for (const line of outcome.reason.split('\n')) out.log(`  ${line}`);
      if (options.verbose) printRawOutput(outcome.output, out);
      else out.log(out.paint('muted', '加 --verbose 可以看到测试工具的原始输出。'));
      return;
    }
    out.log(out.paint('failure', `判题没能跑完：${outcome.reason}。`));
    out.log('可能的原因有两种：');
    out.log(
      `  1. 代码让测试进程提前结束了${exitExample(outcome.language)}，测试工具来不及写报告；`,
    );
    out.log('  2. 测试工具本身没跑起来，比如依赖没装好、配置出错。');
    out.log('下面是测试工具的输出，可以从最后几行找原因：');
    out.log();
    for (const line of lastLines(outcome.output, OUTPUT_PREVIEW_LINES)) out.log(`  ${line}`);
    return;
  }

  printResults(outcome, out, options);
}

const wholeSeconds = (ms: number): number => Math.max(1, Math.round(ms / 1000));

type Completed = Extract<JudgeOutcome, { kind: 'completed' }>;

function printResults(outcome: Completed, out: Output, options: FormatOptions): void {
  const view = {
    dirs: options.dirs,
    out,
    verbose: options.verbose,
  };
  // 整个测试文件没能运行的那几条不是要求，单独说明一次，不计入要求数
  const loadFailures = outcome.results.filter((result) => result.loadFailed === true);
  const requirements = outcome.results.filter((result) => result.loadFailed !== true);
  const failed = requirements.filter((result) => !result.passed);
  const unsupported = requirements.filter((result) => result.unsupported !== undefined);
  const passed = requirements.filter(
    (result) => result.passed && result.unchecked !== true && result.unsupported === undefined,
  );
  const unchecked = requirements.filter((result) => result.unchecked === true);
  // 被跳过的，以及和「没能运行」同一个原因（如服务没就绪）没满足的，都是还没法验证的要求
  const unverified = failed.filter(
    (result) => result.skipped === true || sameReasonAsAny(result, loadFailures),
  );
  const toExplain = failed.filter((result) => !unverified.includes(result));

  printOutOfTime(requirements, out);

  // 服务没启动起来，每条要求没有结论都是因为它，条数没有意义
  const notStarted =
    toExplain.length === 0 && loadFailures.some(({ message }) => isStartupFailure(message));
  if (loadFailures.length > 0) {
    printLoadFailures(loadFailures, notStarted ? 0 : unverified.length, view);
  }

  // 代码一运行就出错：同一个错误让多条要求一起没满足，先单独说明，修好它再看各条要求
  const crash = findSharedCrash(toExplain, options.dirs);
  if (crash !== undefined) {
    out.log(out.paint('failure', '代码运行就出错了，先修好它：'));
    out.log(`  ${crash.info.headline}`);
    if (crash.info.location !== undefined) out.log(`  位置：${crash.info.location}`);
    out.log(
      crash.members.size === toExplain.length
        ? `  下面没满足的 ${crash.members.size} 条要求都是因为它。`
        : `  下面没满足的要求里有 ${crash.members.size} 条是因为它，其余的见「没满足的原因」。`,
    );
    out.log();
  }

  const steps = options.verbose || loadFailures.length > 0 ? undefined : groupBySteps(requirements);
  if (steps !== undefined) {
    printSteps(steps, view, crash?.members);
  } else if (loadFailures.length === 0) {
    printRequirementLists(failed, passed, view, crash?.members, { unchecked, unsupported });
  } else if (toExplain.length > 0) {
    // 部分测试文件没能运行：还没法验证的不逐条列出，只列其余没满足的
    printRequirementLists(toExplain, [], view, crash?.members);
  }

  const total = requirements.length - unsupported.length;
  const notRun = failed.filter(isNotRun);
  // 有测试文件没能运行时，因此没有结论的要求不算没满足
  const missed = loadFailures.length > 0 ? toExplain.length : failed.length - notRun.length;
  if (outcome.lingered === true) {
    out.log(
      out.paint(
        'warning',
        '用例都跑完了，但测试进程到时间还没退出，已强制结束：可能有没关掉的定时器、连接或服务。',
      ),
    );
  }
  const counts = [
    `${total} 条要求中 ${passed.length} 条满足`,
    ...(unchecked.length === 0 ? [] : [`${unchecked.length} 条没有检验`]),
    ...(missed === 0 ? [] : [`${missed} 条没满足`]),
    ...(failed.length === missed ? [] : [`${failed.length - missed} 条没有跑到`]),
    ...(unsupported.length === 0 ? [] : [`另有 ${unsupported.length} 条这个系统上不检查`]),
  ].join('，');
  if (isPassed(outcome)) {
    out.log(passedText(outcome, { total, counts, unchecked, unsupported }, out));
    if (options.solutionHint !== undefined) out.log(`可以对照参考答案：${options.solutionHint}`);
  } else if (nothingChecked(outcome)) {
    out.log(out.paint('warning', '这节课的要求在这个系统上都不检查，说不出你的代码对不对。'));
  } else if (failed.length === 0 && loadFailures.length === 0) {
    // 用例都过了，但测试工具以非 0 退出：多半是测试之外的报错，原始输出里才有原因
    out.log(
      out.paint(
        'failure',
        `判了的 ${total} 条要求都满足，但测试工具报告了其他错误（退出码 ${outcome.commandExitCode}），还不能算通过。`,
      ),
    );
    if (!options.verbose) {
      for (const line of lastLines(outcome.output, OUTPUT_PREVIEW_LINES)) out.log(`  ${line}`);
    }
  } else if (hasNoVerdict(outcome)) {
    out.log(
      out.paint('failure', `${counts}，还说不出你的代码对不对。`) +
        `先再运行一次 ${options.retryCommand}，还是这样就按上面写的错误处理`,
    );
  } else if (total === 0 || notStarted) {
    out.log(
      out.paint(
        'failure',
        notStarted
          ? '服务没有启动起来，还不知道各条要求的情况。'
          : '判题测试没能运行，还不知道各条要求的情况。',
      ) + `改完再运行 ${options.retryCommand}`,
    );
  } else {
    out.log(out.paint('failure', `${counts}。`) + `改完再运行 ${options.retryCommand}`);
  }

  if (outcome.unchecked !== undefined) {
    const { what, reason } = outcome.unchecked;
    out.log(out.paint('warning', `这次没有做${what}：${reason}`));
  }
  for (const note of outcome.notes ?? []) out.log(out.paint('warning', `提醒：${note}`));

  if (options.verbose) {
    const stacks = outcome.results.filter((result) => !result.passed && result.stack !== undefined);
    if (stacks.length > 0) {
      out.log();
      out.log(out.paint('strong', '堆栈：'));
      for (const result of stacks) {
        out.log(out.paint('failure', `  ✗ ${result.name}`));
        for (const line of indent(result.stack!, '    ')) out.log(out.paint('muted', line));
        out.log();
      }
    }
    printRawOutput(outcome.output, out);
  } else if (outcome.results.some((result) => !result.passed && result.stack !== undefined)) {
    out.log(out.paint('muted', '加 --verbose 可以看到全部要求、堆栈和测试工具的原始输出。'));
  } else if (steps !== undefined) {
    out.log(out.paint('muted', '加 --verbose 可以看到全部要求。'));
  }
}

/** 适配器自己掐着时间、在总限时之前停下来的：前面的要求把时间用完了，后面的没有跑到。先说清卡在哪一条 */
function printOutOfTime(requirements: readonly CaseResult[], out: Output): void {
  const left = requirements.filter(
    ({ skipped, message }) => skipped === true && /判题的时间(?:用完了|。)/.test(message ?? ''),
  );
  const stuck = requirements.flatMap((result, index) => {
    const spent = /运行了 ?([\d.]+ ?秒)还没结束/.exec(result.message ?? '')?.[1];
    return spent === undefined
      ? []
      : [`卡在第 ${index + 1} 条（一共 ${requirements.length} 条）：${result.name}，跑了 ${spent}`];
  });
  // 总限时到了被强制结束的，前面已经说过
  if (left.length === 0 || stuck.length === 0) return;
  out.log(out.paint('failure', `判题的时间用完了，有 ${left.length} 条要求没有跑到。`));
  for (const line of stuck) out.log(line);
  out.log();
}

/** 契约测试启动不了被测服务时写的说明，见两份契约测试的 src/harness/target.ts、gateway.ts */
function isStartupFailure(message: string | undefined): boolean {
  return /^被测(?:服务|网关)没有就绪/.test(message ?? '');
}

function sameReasonAsAny(result: CaseResult, others: CaseResult[]): boolean {
  return others.some((other) => groupByReason([result, other], true).length === 1);
}

interface View {
  dirs: FormatOptions['dirs'];
  out: Output;
  verbose: boolean;
}

/** 整个测试文件没能运行：同一段说明只显示一次，被跳过的要求只给条数。 */
function printLoadFailures(
  loadFailures: CaseResult[],
  unverified: number,
  { out, dirs }: View,
): void {
  const startup = loadFailures.every(({ message }) => isStartupFailure(message));
  out.log(out.paint('failure', startup ? '你的服务没有启动起来：' : '判题测试没能运行：'));
  for (const group of groupByReason(loadFailures, true)) {
    const result = group.results[0]!;
    const crash = dirs === undefined ? undefined : findCrash(result, dirs);
    const message = result.message?.trim();
    const hasValues = result.expected !== undefined || result.actual !== undefined;
    // Vitest 的简短消息可能不带错误类型，从堆栈标题补齐，但默认不显示堆栈。
    const headline = crash?.headline ?? result.stack?.split('\n', 1)[0];
    const [firstLine = '', ...rest] = (message ?? '').split('\n');
    const diagnostic =
      firstLine !== '' && headline?.endsWith(`: ${firstLine}`) === true
        ? [headline, ...rest].join('\n')
        : message || crash?.headline;
    const details = {
      ...result,
      message:
        (hasValues && message) ||
        (startup
          ? '服务启动不了，每条要求都没法判。先解决它'
          : '判题测试在加载或准备时失败，请根据实际错误检查相关代码或测试环境。'),
      expected:
        result.expected ??
        (startup ? '服务能启动，就绪检查返回 200' : '判题测试能完成加载和准备，并开始运行'),
      actual: result.actual ?? (hasValues ? undefined : diagnostic) ?? '测试工具没有提供错误说明',
    };
    if (
      crash !== undefined &&
      ![details.message, details.expected, details.actual].some((part) =>
        part.includes(crash.headline),
      )
    ) {
      out.log(`  代码运行就出错了，先修好它：${crash.headline}`);
    }
    printMessage(details, out, '  ');
    if (crash?.location !== undefined) out.log(`  位置：${crash.location}`);
    out.log();
  }
  if (startup) return;
  out.log(
    out.paint(
      'failure',
      unverified > 0 ? `${unverified} 条要求都还没法验证。` : '各条要求都还没法验证。',
    ),
  );
  out.log();
}

/** 没满足的要求里，3 条以上因为同一个错误没满足时，返回这个错误和这些要求。 */
function findSharedCrash(
  failed: CaseResult[],
  dirs: FormatOptions['dirs'],
): { info: CrashInfo; members: Set<CaseResult> } | undefined {
  if (dirs === undefined) return undefined;
  for (const group of groupByReason(failed)) {
    if (group.results.length < SAME_REASON_THRESHOLD) continue;
    const info = findCrash(group.results[0]!, dirs);
    if (info !== undefined) return { info, members: new Set(group.results) };
  }
  return undefined;
}

/** 没有跑到，而且知道原因 */
function isNotRun(result: CaseResult): boolean {
  return result.skipped === true && result.message !== undefined;
}

function notRunLabel(result: CaseResult): string {
  if (result.skipped !== true) return '';
  return isNotRun(result) ? '（没有跑到）' : '（被跳过）';
}

/** 不分步的课程：没满足的、已满足的、没满足的原因。 */
function printRequirementLists(
  failed: CaseResult[],
  passed: CaseResult[],
  view: View,
  explainedAbove?: Set<CaseResult>,
  {
    unchecked = [],
    unsupported = [],
  }: { unchecked?: readonly CaseResult[]; unsupported?: readonly CaseResult[] } = {},
): void {
  const { out } = view;
  const notRun = failed.filter(isNotRun);
  const missed = failed.filter((result) => !isNotRun(result));
  if (missed.length > 0) {
    out.log(out.paint('failure', `没满足的要求（${missed.length} 条）：`));
    for (const result of missed) {
      out.log(out.paint('failure', `  ✗ ${result.name}${notRunLabel(result)}`));
    }
    out.log();
  }
  if (notRun.length > 0) {
    out.log(out.paint('warning', `没有跑到的要求（${notRun.length} 条）：`));
    for (const result of notRun) out.log(out.paint('warning', `  ? ${result.name}`));
    out.log();
  }
  if (passed.length > 0) {
    out.log(out.paint('success', `已满足的要求（${passed.length} 条）：`));
    for (const result of passed) out.log(out.paint('success', `  ✓ ${result.name}`));
    out.log();
  }
  if (unchecked.length > 0) {
    out.log(out.paint('warning', `没有检验的要求（${unchecked.length} 条）：`));
    for (const result of unchecked) out.log(out.paint('warning', `  ? ${result.name}`));
    out.log();
  }
  if (unsupported.length > 0) {
    out.log(out.paint('muted', `这个系统上不检查的要求（${unsupported.length} 条）：`));
    for (const result of unsupported) {
      out.log(out.paint('muted', `  - ${result.name}（${result.unsupported}）`));
    }
    out.log();
  }
  printReasons(failed, view, explainedAbove);
}

/**
 * 分步的课程：先列每一步的满足条数，再详细列出第一个没完成的步骤；后面的步骤只给条数。
 */
function printSteps(steps: StepGroup[], view: View, explainedAbove?: Set<CaseResult>): void {
  const { out } = view;
  out.log(out.paint('strong', '各步进度：'));
  for (const group of steps) {
    const unchecked = group.results.filter((result) => result.unchecked === true).length;
    const skipped = group.results.filter((result) => result.unsupported !== undefined).length;
    const total = group.results.length - skipped;
    const done = group.results.filter((result) => result.passed).length - unchecked - skipped;
    if (total === 0) {
      out.log(out.paint('muted', `  - ${group.label}：${skipped} 条都是这个系统上不检查的`));
      continue;
    }
    const [mark, style] =
      done === total
        ? (['✓', 'success'] as const)
        : done + unchecked === total
          ? (['?', 'warning'] as const)
          : (['✗', 'failure'] as const);
    const rest = [
      unchecked === 0 ? '' : `，${unchecked} 条没有检验`,
      skipped === 0 ? '' : `，另有 ${skipped} 条这个系统上不检查`,
    ].join('');
    out.log(out.paint(style, `  ${mark} ${group.label}：${total} 条要求中 ${done} 条满足${rest}`));
  }
  out.log();

  const current = steps.find((group) => group.results.some((result) => !result.passed));
  if (current === undefined) return;
  const failed = current.results.filter((result) => !result.passed);
  out.log(
    out.paint('strong', `先完成「${current.label}」，这一步还有 ${failed.length} 条要求没满足：`),
  );
  for (const result of failed) {
    out.log(out.paint('failure', `  ✗ ${result.name}${notRunLabel(result)}`));
  }
  out.log();
  printReasons(failed, view, explainedAbove);
  const later = steps.filter(
    (group) => group.step > current.step && group.results.some((r) => !r.passed),
  );
  if (later.length > 0) {
    out.log(out.paint('muted', '后面几步的要求等这一步完成后再看。'));
    out.log();
  }
}

/** 每条没满足的说明、期望值、实际值；3 条以上说明完全相同时只完整显示一次。 */
function printReasons(failed: CaseResult[], { out }: View, explainedAbove?: Set<CaseResult>): void {
  const explained = failed.filter(
    (result) =>
      (result.skipped !== true || result.message !== undefined) &&
      explainedAbove?.has(result) !== true,
  );
  if (explained.length === 0) return;
  out.log(out.paint('strong', explained.every(isNotRun) ? '没有跑到的原因：' : '没满足的原因：'));
  for (const group of groupByReason(explained)) {
    const [first] = group.results;
    if (
      group.results.length >= SAME_REASON_THRESHOLD &&
      group.results.length === explained.length
    ) {
      // 名字刚在上面列过，不再重复
      out.log(out.paint('failure', `  ✗ 上面 ${group.results.length} 条要求的原因相同：`));
    } else if (group.results.length >= SAME_REASON_THRESHOLD) {
      out.log(out.paint('failure', `  ✗ 下面 ${group.results.length} 条要求的原因相同：`));
      for (const result of group.results) out.log(out.paint('failure', `      ${result.name}`));
    } else {
      for (const result of group.results) out.log(out.paint('failure', `  ✗ ${result.name}`));
    }
    printMessage(first!, out, '    ');
    out.log();
  }
}

function printMessage(result: CaseResult, out: Output, prefix: string): void {
  if (result.message !== undefined && result.message !== '') {
    const [head = '', ...rest] = result.message.split('\n');
    out.log(`${prefix}说明：${head}`);
    for (const line of rest) out.log(`${prefix}      ${line}`);
  }
  if (result.expected !== undefined) printValue('期望', result.expected, out, prefix);
  if (result.actual !== undefined) printValue('实际', result.actual, out, prefix);
}

/** 单行值跟在标签后面；多行值（如格式化的 JSON）另起一行，整体右移，各行之间的相对缩进不变。 */
function printValue(label: string, value: string, out: Output, prefix = '    '): void {
  const lines = (value === '' ? '（空）' : value).split('\n');
  if (lines.length === 1) {
    out.log(`${prefix}${label}：${lines[0]}`);
    return;
  }
  out.log(`${prefix}${label}：`);
  for (const line of lines) out.log(`${prefix}  ${line}`);
}

function printRawOutput(output: string, out: Output): void {
  if (output.trim() === '') return;
  out.log();
  out.log(out.paint('strong', '测试工具的原始输出：'));
  for (const line of lastLines(output, 400)) out.log(out.paint('muted', `  ${line}`));
}
