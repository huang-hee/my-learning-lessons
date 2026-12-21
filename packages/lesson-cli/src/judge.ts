import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Output } from './context.ts';
import { ExitCode, type ExitCodeValue } from './exit-codes.ts';
import type { LessonLocation } from './lessons.ts';
import { fillPlaceholders } from './placeholders.ts';
import { OutputTail, spawnManaged } from './process.ts';
import { isolatedPythonBytecode } from './python-bytecode.ts';
import {
  findCrash,
  groupByReason,
  groupBySteps,
  SAME_REASON_THRESHOLD,
  type CrashInfo,
  type StepGroup,
} from './judge-view.ts';
import { reporterAdapters, type CaseResult } from './reporters/index.ts';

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
    }
  | { kind: 'timeout'; timeoutMs: number; output: string }
  | { kind: 'no-report'; reason: string; output: string }
  | { kind: 'spawn-error'; command: string; reason: string };

export interface JudgeOptions {
  /** 被测代码目录 */
  targetDir: string;
  env: NodeJS.ProcessEnv;
  /** 覆盖 lesson.json 的总超时，供测试使用 */
  timeoutMs?: number;
}

/**
 * 对指定目录跑一节课的判题命令，把报告转成统一结果。
 * 判题命令的输出不直接给学习者看：先收起来，只有出错或 --verbose 时才展示。
 */
export async function judge(
  location: LessonLocation,
  options: JudgeOptions,
): Promise<JudgeOutcome> {
  const { meta, lessonDir, testsDir } = location;
  const reportDir = mkdtempSync(join(tmpdir(), 'lesson-report-'));
  const reportPath = join(reportDir, meta.test.reporter === 'junit' ? 'report.xml' : 'report.json');
  const command = fillPlaceholders(meta.test.command, {
    lesson: lessonDir,
    target: options.targetDir,
    tests: testsDir,
    report: reportPath,
  });
  const timeoutMs = options.timeoutMs ?? meta.test.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;

  try {
    const tail = new OutputTail();
    const child = spawnManaged(command, {
      cwd: lessonDir,
      env: {
        ...options.env,
        ...(meta.language === 'python' ? isolatedPythonBytecode(reportDir) : {}),
        LESSON_TARGET: options.targetDir,
        // 报告里的错误信息不要带终端颜色码
        NO_COLOR: '1',
        FORCE_COLOR: '0',
      },
      output: 'pipe',
    });
    child.child.stdout?.on('data', (chunk: Buffer) => tail.push(chunk));
    child.child.stderr?.on('data', (chunk: Buffer) => tail.push(chunk));

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void child.kill();
    }, timeoutMs);
    const exit = await child.exited;
    clearTimeout(timer);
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
    const report = readReport(reportPath, meta.test.reporter);
    if (timedOut) {
      // 报告已经完整写出：用例都跑完了，只是进程没有退出，按报告的结果判，不当作死循环
      return 'results' in report
        ? {
            kind: 'completed',
            results: report.results,
            commandExitCode: null,
            output,
            lingered: true,
          }
        : { kind: 'timeout', timeoutMs, output };
    }
    if ('reason' in report) return { kind: 'no-report', reason: report.reason, output };
    return { kind: 'completed', results: report.results, commandExitCode: exit.code, output };
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
}

function readReport(
  reportPath: string,
  reporter: LessonLocation['meta']['test']['reporter'],
): { results: CaseResult[] } | { reason: string } {
  if (!existsSync(reportPath)) return { reason: '测试工具没有写出判题报告' };
  let results: CaseResult[];
  try {
    results = reporterAdapters[reporter].read(reportPath);
  } catch (error) {
    return {
      reason: `判题报告无法解析：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return results.length === 0 ? { reason: '没有找到任何判题用例' } : { results };
}

export function isPassed(outcome: JudgeOutcome): boolean {
  return (
    outcome.kind === 'completed' &&
    // 被强制结束的进程没有正常的退出码，只看报告
    (outcome.commandExitCode === 0 || outcome.lingered === true) &&
    outcome.results.every((result) => result.passed)
  );
}

export function judgeExitCode(outcome: JudgeOutcome): ExitCodeValue {
  switch (outcome.kind) {
    case 'completed':
      return isPassed(outcome) ? ExitCode.ok : ExitCode.failed;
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
    out.log('常见原因：代码里有死循环、在等一个永远不会来的结果，或者请求没有被中断。');
    if (options.verbose) printRawOutput(outcome.output, out);
    else out.log(out.paint('muted', '加 --verbose 可以看到测试工具的原始输出。'));
    return;
  }

  if (outcome.kind === 'no-report') {
    out.log(out.paint('failure', `判题没能跑完：${outcome.reason}。`));
    out.log('可能的原因有两种：');
    out.log(
      '  1. 代码让测试进程提前结束了，比如调用了 process.exit、os._exit，测试工具来不及写报告；',
    );
    out.log('  2. 测试工具本身没跑起来，比如依赖没装好、配置出错。');
    out.log('下面是测试工具的输出，可以从最后几行找原因：');
    out.log();
    for (const line of lastLines(outcome.output, OUTPUT_PREVIEW_LINES)) out.log(`  ${line}`);
    return;
  }

  const view = {
    dirs: options.dirs,
    out,
    verbose: options.verbose,
  };
  // 整个测试文件没能运行的那几条不是要求，单独说明一次，不计入要求数
  const loadFailures = outcome.results.filter((result) => result.loadFailed === true);
  const requirements = outcome.results.filter((result) => result.loadFailed !== true);
  const failed = requirements.filter((result) => !result.passed);
  const passed = requirements.filter((result) => result.passed);
  // 被跳过的，以及和「没能运行」同一个原因（如服务没就绪）没满足的，都是还没法验证的要求
  const unverified = failed.filter(
    (result) => result.skipped === true || sameReasonAsAny(result, loadFailures),
  );
  const toExplain = failed.filter((result) => !unverified.includes(result));

  if (loadFailures.length > 0) {
    printLoadFailures(loadFailures, unverified.length, view);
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
    printRequirementLists(failed, passed, view, crash?.members);
  } else if (toExplain.length > 0) {
    // 部分测试文件没能运行：还没法验证的不逐条列出，只列其余没满足的
    printRequirementLists(toExplain, [], view, crash?.members);
  }

  const total = requirements.length;
  if (outcome.lingered === true) {
    out.log(
      out.paint(
        'warning',
        '用例都跑完了，但测试进程到时间还没退出，已强制结束：可能有没关掉的定时器、连接或服务。',
      ),
    );
  }
  if (isPassed(outcome)) {
    out.log(out.paint('success', `全部 ${total} 条要求都满足了。`));
    if (options.solutionHint !== undefined) out.log(`可以对照参考答案：${options.solutionHint}`);
  } else if (failed.length === 0 && loadFailures.length === 0) {
    // 用例都过了，但测试工具以非 0 退出：多半是测试之外的报错，原始输出里才有原因
    out.log(
      out.paint(
        'failure',
        `${total} 条要求都满足，但测试工具报告了其他错误（退出码 ${outcome.commandExitCode}）。`,
      ),
    );
    if (!options.verbose) {
      for (const line of lastLines(outcome.output, OUTPUT_PREVIEW_LINES)) out.log(`  ${line}`);
    }
  } else if (total === 0) {
    out.log(
      out.paint('failure', '判题测试没能运行，还不知道各条要求的情况。') +
        `改完再运行 ${options.retryCommand}`,
    );
  } else {
    out.log(
      out.paint(
        'failure',
        `${total} 条要求中 ${passed.length} 条满足，${failed.length} 条没满足。`,
      ) + `改完再运行 ${options.retryCommand}`,
    );
  }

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
  out.log(out.paint('failure', '判题测试没能运行：'));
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
        '判题测试在加载或准备时失败，请根据实际错误检查相关代码或测试环境。',
      expected: result.expected ?? '判题测试能完成加载和准备，并开始运行',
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

/** 不分步的课程：没满足的、已满足的、没满足的原因。 */
function printRequirementLists(
  failed: CaseResult[],
  passed: CaseResult[],
  view: View,
  explainedAbove?: Set<CaseResult>,
): void {
  const { out } = view;
  if (failed.length > 0) {
    out.log(out.paint('failure', `没满足的要求（${failed.length} 条）：`));
    for (const result of failed) {
      out.log(
        out.paint('failure', `  ✗ ${result.name}${result.skipped === true ? '（被跳过）' : ''}`),
      );
    }
    out.log();
  }
  if (passed.length > 0) {
    out.log(out.paint('success', `已满足的要求（${passed.length} 条）：`));
    for (const result of passed) out.log(out.paint('success', `  ✓ ${result.name}`));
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
    const done = group.results.filter((result) => result.passed).length;
    const total = group.results.length;
    const line = `  ${done === total ? '✓' : '✗'} ${group.label}：${total} 条要求中 ${done} 条满足`;
    out.log(out.paint(done === total ? 'success' : 'failure', line));
  }
  out.log();

  const current = steps.find((group) => group.results.some((result) => !result.passed));
  if (current === undefined) return;
  const failed = current.results.filter((result) => !result.passed);
  out.log(
    out.paint('strong', `先完成「${current.label}」，这一步还有 ${failed.length} 条要求没满足：`),
  );
  for (const result of failed) {
    out.log(
      out.paint('failure', `  ✗ ${result.name}${result.skipped === true ? '（被跳过）' : ''}`),
    );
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
    (result) => result.skipped !== true && explainedAbove?.has(result) !== true,
  );
  if (explained.length === 0) return;
  out.log(out.paint('strong', '没满足的原因：'));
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
