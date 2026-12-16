import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUTANTS, type Mutant } from './mutants.ts';
import type { ResultLine } from './result-reporter.ts';

/**
 * 把学习者的测试在正确实现、每个错误实现上各跑一遍，再在正确实现上倒序、打乱顺序各跑一遍。判题和示例共用。
 *
 * 做法：学习者的代码复制成几份，目录名是随机的；每份的 src、spec、schema.sql 换成参考答案的版本。
 * 错误实现不写进文件：由测试工具在加载模块时替换（见 learner.vitest.config.ts），
 * 学习者的测试读到的文件、目录名都和正确实现的一样，只能靠行为发现错误。
 * 一个 Vitest 进程跑完所有副本，逐行读回每个测试的结果。
 */

const LESSON_DIR = fileURLToPath(new URL('..', import.meta.url));
const REFERENCE_DIR = join(LESSON_DIR, 'solution');
/** 每份副本里都换成参考答案的版本：被测的服务和规格，学习者改过也不算 */
const REFERENCE_PATHS = ['src', 'spec', 'schema.sql'] as const;
const isWindows = process.platform === 'win32';

/** 一遍运行：在哪种实现上、按什么顺序跑 */
export interface Run {
  id: string;
  /** 给人看的名字 */
  title: string;
  mutant?: Mutant;
  order: 'normal' | 'reverse' | 'shuffle';
}

export const CORRECT: Run = { id: 'correct', title: '正确的实现', order: 'normal' };
export const REVERSED: Run = { id: 'reversed', title: '正确的实现，倒序', order: 'reverse' };
export const SHUFFLED: Run = { id: 'shuffled', title: '正确的实现，打乱顺序', order: 'shuffle' };
export const MUTANT_RUNS: readonly Run[] = MUTANTS.map((mutant) => ({
  id: mutant.id,
  title: mutant.bug,
  mutant,
  order: 'normal',
}));
export const ALL_RUNS: readonly Run[] = [CORRECT, ...MUTANT_RUNS, REVERSED, SHUFFLED];

export interface CaseOutcome {
  /** 用例名，带上所在的 describe */
  name: string;
  /** passed / failed / skipped；started 表示开始了但没有结束（被强制结束时卡在这里） */
  state: 'passed' | 'failed' | 'skipped' | 'started';
  error?: string;
  assertionCalls?: number;
}

export interface RunOutcome {
  /** 键是「文件 > 用例名」，同一个用例在不同的运行里键相同 */
  cases: Map<string, CaseOutcome>;
  /** 测试文件没能加载、beforeAll 失败时的错误，带上文件名 */
  moduleErrors: string[];
}

export interface RunReport {
  /** finished：正常跑完；timeout：超过总时长被强制结束；crashed：Vitest 自己没跑起来 */
  kind: 'finished' | 'timeout' | 'crashed';
  timeoutMs: number;
  outcomes: Map<string, RunOutcome>;
  /** 测试文件之外的错误，如测试结束后才抛出的异常 */
  unhandledErrors: string[];
  /** Vitest 的原始输出，出问题时用来排查 */
  output: string;
}

/** 交给 learner.vitest.config.ts 的运行计划。配置读完就删掉这个文件，学习者的测试读不到 */
export interface Plan {
  results: string;
  /** 目录名 → 错误实现的编号 */
  mutants: Record<string, string>;
  normal: string[];
  reverse: string[];
  shuffle: string[];
  maxWorkers: number;
}

function vitestBin(): string {
  const require = createRequire(join(LESSON_DIR, 'package.json'));
  return join(dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
}

/** 去掉外层测试工具写进环境变量的值，免得内层的 Vitest 以为自己是被嵌套启动的 */
function cleanEnv(): NodeJS.ProcessEnv {
  const runnerKeys = new Set(['NODE_ENV', 'TEST', 'BASE_URL', 'MODE', 'DEV', 'PROD', 'SSR']);
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !runnerKeys.has(key) && !key.startsWith('VITEST') && key !== 'LESSON_TARGET',
    ),
  );
}

/**
 * 复制学习者的代码，被测的部分换成参考答案。不复制 node_modules（换成指向课程依赖的链接），
 * 也不复制 tsconfig：workspace 里的 tsconfig 用相对路径继承课程的配置，复制走就找不到了，跑测试也用不到它
 */
function prepareCopy(targetDir: string, dir: string): void {
  const target = realpathSync(targetDir);
  cpSync(target, dir, {
    recursive: true,
    filter: (source) => {
      const name = basename(source);
      return name !== 'node_modules' && !/^tsconfig.*\.json$/.test(name);
    },
  });
  // 只覆盖参考答案里有的文件：学习者自己加的辅助文件留着
  for (const path of REFERENCE_PATHS) {
    cpSync(join(REFERENCE_DIR, path), join(dir, path), { recursive: true, force: true });
  }
  symlinkSync(
    realpathSync(join(LESSON_DIR, 'node_modules')),
    join(dir, 'node_modules'),
    isWindows ? 'junction' : 'dir',
  );
}

/** 同时跑几个测试文件：按核数定，至少 2 个。学习者的测试大多在等数据库，比核数略多一点也不会更慢 */
export function defaultWorkers(): number {
  return Math.max(2, Math.min(8, availableParallelism()));
}

// region run
export async function runLearnerTests(
  targetDir: string,
  options: {
    /** 判题起好的 PostgreSQL：学习者的 startPostgres() 在它上面建自己的库，不再各起一个实例 */
    databaseUrl: string;
    runs?: readonly Run[];
    timeoutMs?: number;
    maxWorkers?: number;
    /** 示例脚本用：按 Ctrl+C 或被结束时删掉临时目录再退出。判题由测试工具管理进程，不开 */
    cleanupOnSignal?: boolean;
  },
): Promise<RunReport> {
  const runs = options.runs ?? ALL_RUNS;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lesson-2-18-')));
  const onSignal = () => {
    running?.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
    process.exit(130);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  if (options.cleanupOnSignal === true)
    for (const signal of signals) process.once(signal, onSignal);
  try {
    // 目录名随机：从路径上看不出是哪一遍
    const dirOf = new Map<string, string>();
    const runOf = new Map<string, Run>();
    for (const run of runs) {
      const dir = `r${randomBytes(6).toString('hex')}`;
      dirOf.set(run.id, dir);
      runOf.set(dir, run);
      prepareCopy(targetDir, join(root, dir));
    }
    const plan: Plan = {
      results: join(root, `${randomBytes(6).toString('hex')}.jsonl`),
      mutants: Object.fromEntries(
        runs.flatMap((run) => (run.mutant ? [[dirOf.get(run.id)!, run.mutant.id]] : [])),
      ),
      normal: runs.filter((run) => run.order === 'normal').map((run) => dirOf.get(run.id)!),
      reverse: runs.filter((run) => run.order === 'reverse').map((run) => dirOf.get(run.id)!),
      shuffle: runs.filter((run) => run.order === 'shuffle').map((run) => dirOf.get(run.id)!),
      maxWorkers: options.maxWorkers ?? defaultWorkers(),
    };
    const planFile = join(tmpdir(), `lesson-2-18-plan-${randomBytes(6).toString('hex')}.json`);
    writeFileSync(planFile, JSON.stringify(plan));
    const result = await spawnVitest(root, planFile, options.databaseUrl, timeoutMs);
    rmSync(planFile, { force: true });
    return {
      ...collect(plan.results, runs, runOf),
      kind: kindOf(result, plan.results),
      timeoutMs,
      output: result.output,
    };
  } finally {
    for (const signal of signals) process.off(signal, onSignal);
    rmSync(root, { recursive: true, force: true });
  }
}
// endregion run

function kindOf(result: { timedOut: boolean }, resultsFile: string): RunReport['kind'] {
  if (result.timedOut) return 'timeout';
  const ended =
    existsSync(resultsFile) && readFileSync(resultsFile, 'utf8').includes('"type":"end"');
  return ended ? 'finished' : 'crashed';
}

function collect(
  resultsFile: string,
  runs: readonly Run[],
  runOf: Map<string, Run>,
): Pick<RunReport, 'outcomes' | 'unhandledErrors'> {
  const lines = existsSync(resultsFile)
    ? readFileSync(resultsFile, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as ResultLine)
    : [];
  const outcomes = new Map<string, RunOutcome>(
    runs.map((run) => [run.id, { cases: new Map(), moduleErrors: [] }]),
  );
  const unhandledErrors: string[] = [];
  for (const line of lines) {
    if (line.type === 'end') {
      unhandledErrors.push(...line.errors);
      continue;
    }
    // 模块路径形如 r1a2b3c/tests/unit.test.ts：第一段是哪一遍，后面是学习者的测试文件
    const [dir = '', ...rest] = line.module.split('/');
    const run = runOf.get(dir);
    const outcome = run === undefined ? undefined : outcomes.get(run.id);
    if (outcome === undefined) continue;
    const file = rest.join('/');
    if (line.type === 'module') {
      outcome.moduleErrors.push(...line.errors.map((error) => `${file}：${error}`));
    } else if (line.type === 'start') {
      outcome.cases.set(`${file} > ${line.test}`, { name: line.test, state: 'started' });
    } else {
      outcome.cases.set(`${file} > ${line.test}`, {
        name: line.test,
        state: line.state === 'passed' || line.state === 'failed' ? line.state : 'skipped',
        ...(line.error === undefined ? {} : { error: line.error }),
        ...(line.assertionCalls === undefined ? {} : { assertionCalls: line.assertionCalls }),
      });
    }
  }
  return { outcomes, unhandledErrors };
}

/** 正在运行的测试进程，收到结束信号时一起结束 */
let running: ChildProcess | undefined;

function spawnVitest(root: string, planFile: string, databaseUrl: string, timeoutMs: number) {
  return new Promise<{ timedOut: boolean; output: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [vitestBin(), 'run', '--config', join(LESSON_DIR, 'dev', 'learner.vitest.config.ts')],
      {
        cwd: root,
        env: {
          ...cleanEnv(),
          JUDGE_ROOT: root,
          JUDGE_PLAN: planFile,
          // lesson-kit 的 startPostgres() 先看这个变量：有就在这个实例上建一个新库，不再起新实例
          TEST_DATABASE_URL: databaseUrl,
          NO_COLOR: '1',
        },
      },
    );
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    let timedOut = false;
    // 测试里的死循环会占住线程，Vitest 自己的超时管不了，只能整个进程结束掉
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    running = child;
    child.on('close', () => {
      running = undefined;
      clearTimeout(timer);
      resolve({ timedOut, output });
    });
  });
}

/** 在正确实现上（正常顺序）通过的用例：只有它们失败了才说明「发现了错误」 */
export function validCases(report: RunReport): Map<string, CaseOutcome> {
  const correct = report.outcomes.get(CORRECT.id);
  return new Map([...(correct?.cases ?? [])].filter(([, item]) => item.state === 'passed'));
}

/** 某一遍运行里，哪些有效用例失败了 */
export function failedIn(report: RunReport, runId: string): CaseOutcome[] {
  const outcome = report.outcomes.get(runId);
  return [...validCases(report)]
    .map(([key]) => outcome?.cases.get(key))
    .filter((item): item is CaseOutcome => item?.state === 'failed');
}
