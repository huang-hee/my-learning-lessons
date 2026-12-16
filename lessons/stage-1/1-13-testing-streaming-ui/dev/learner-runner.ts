import { spawn, type ChildProcess } from 'node:child_process';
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
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPatches, MUTANTS, type Mutant } from './mutants.ts';
import type { ResultLine } from './result-reporter.ts';

/**
 * 把学习者的测试在正确实现和每个错误实现上各跑一遍。判题和示例共用。
 *
 * 做法：学习者的代码复制成几份，每份把被测的三个文件换成判题自带的版本（正确的，或改了一处的），
 * 再用一个 Vitest 进程把所有副本里的测试一起跑完，逐行读回每个测试的结果。
 */

const LESSON_DIR = fileURLToPath(new URL('..', import.meta.url));
/** 被测的实现：每份副本里都用判题自带的版本覆盖，学习者改过也不算 */
const IMPLEMENTATION_FILES = ['ChatPage.tsx', 'useChatStream.ts', 'readEvents.ts'] as const;
const REFERENCE_SRC = join(LESSON_DIR, 'solution', 'src');
const isWindows = process.platform === 'win32';

export interface Implementation {
  id: string;
  /** 给人看的名字 */
  title: string;
  mutant?: Mutant;
}

export const CORRECT: Implementation = { id: 'correct', title: '正确的实现' };
export const IMPLEMENTATIONS: readonly Implementation[] = [
  CORRECT,
  ...MUTANTS.map((mutant) => ({ id: mutant.id, title: mutant.bug, mutant })),
];

export interface CaseOutcome {
  /** 用例名，带上所在的 describe，如「对话页（组件测试） > 点停止会中断请求」 */
  name: string;
  /** passed / failed / skipped；started 表示开始了但没有结束（被强制结束时卡在这里） */
  state: 'passed' | 'failed' | 'skipped' | 'started';
  error?: string;
  assertionCalls?: number;
}

export interface ImplementationOutcome {
  /** 键是「文件 > 用例名」，同一个用例在不同实现上的键相同 */
  cases: Map<string, CaseOutcome>;
  /** 测试文件没能加载（语法错误、导入失败）时的错误 */
  moduleErrors: string[];
}

export interface RunReport {
  /** finished：正常跑完；timeout：超过总时长被强制结束；crashed：Vitest 自己没跑起来 */
  kind: 'finished' | 'timeout' | 'crashed';
  timeoutMs: number;
  outcomes: Map<string, ImplementationOutcome>;
  /** 测试文件之外的错误，如测试结束后才抛出的异常 */
  unhandledErrors: string[];
  /** Vitest 的原始输出，出问题时用来排查 */
  output: string;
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
      ([key]) => !runnerKeys.has(key) && !key.startsWith('VITEST'),
    ),
  );
}

/**
 * 复制学习者的代码，换上指定的实现。不复制 node_modules（换成指向课程依赖的链接），
 * 也不复制 tsconfig：workspace 里的 tsconfig 用相对路径继承课程的配置，复制走就找不到了，跑测试也用不到它
 */
function prepareCopy(targetDir: string, dir: string, implementation: Implementation): void {
  cpSync(targetDir, dir, {
    recursive: true,
    filter: (source) => {
      const name = basename(source);
      return name !== 'node_modules' && !/^tsconfig.*\.json$/.test(name);
    },
  });
  for (const file of IMPLEMENTATION_FILES) {
    let source = readFileSync(join(REFERENCE_SRC, file), 'utf8');
    if (implementation.mutant?.file === file) source = applyPatches(source, implementation.mutant);
    writeFileSync(join(dir, 'src', file), source);
  }
  symlinkSync(
    realpathSync(join(LESSON_DIR, 'node_modules')),
    join(dir, 'node_modules'),
    isWindows ? 'junction' : 'dir',
  );
}

// region run
export async function runLearnerTests(
  targetDir: string,
  options: {
    implementations?: readonly Implementation[];
    timeoutMs?: number;
    /** 示例脚本用：按 Ctrl+C 或被结束时删掉临时目录再退出。判题由测试工具管理进程，不开 */
    cleanupOnSignal?: boolean;
  } = {},
): Promise<RunReport> {
  const implementations = options.implementations ?? IMPLEMENTATIONS;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lesson-1-13-')));
  const resultsFile = join(root, 'results.jsonl');
  const onSignal = () => {
    running?.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
    process.exit(130);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  if (options.cleanupOnSignal === true)
    for (const signal of signals) process.once(signal, onSignal);
  try {
    for (const implementation of implementations) {
      prepareCopy(targetDir, join(root, implementation.id), implementation);
    }
    const run = await spawnVitest(root, resultsFile, timeoutMs);
    const lines = existsSync(resultsFile)
      ? readFileSync(resultsFile, 'utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as ResultLine)
      : [];
    const outcomes = new Map<string, ImplementationOutcome>(
      implementations.map((item) => [item.id, { cases: new Map(), moduleErrors: [] }]),
    );
    const unhandledErrors: string[] = [];
    let ended = false;
    for (const line of lines) {
      if (line.type === 'end') {
        ended = true;
        unhandledErrors.push(...line.errors);
        continue;
      }
      // 模块路径形如 correct/src/chat.test.tsx：第一段是实现，后面是学习者的测试文件
      const [id = '', ...rest] = line.module.split('/');
      const outcome = outcomes.get(id);
      if (outcome === undefined) continue;
      const file = rest.join('/');
      if (line.type === 'module') {
        outcome.moduleErrors.push(...line.errors);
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
    const kind = run.timedOut ? 'timeout' : ended ? 'finished' : 'crashed';
    return { kind, timeoutMs, outcomes, unhandledErrors, output: run.output };
  } finally {
    for (const signal of signals) process.off(signal, onSignal);
    rmSync(root, { recursive: true, force: true });
  }
}
// endregion run

/** 正在运行的测试进程，收到结束信号时一起结束 */
let running: ChildProcess | undefined;

function spawnVitest(root: string, resultsFile: string, timeoutMs: number) {
  return new Promise<{ timedOut: boolean; output: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [vitestBin(), 'run', '--config', join(LESSON_DIR, 'dev', 'learner.vitest.config.ts')],
      {
        cwd: LESSON_DIR,
        env: { ...cleanEnv(), JUDGE_ROOT: root, JUDGE_RESULTS: resultsFile, NO_COLOR: '1' },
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

/** 在正确实现上通过的用例：只有它们失败了才说明「发现了错误」 */
export function validCases(report: RunReport): Map<string, CaseOutcome> {
  const correct = report.outcomes.get(CORRECT.id);
  return new Map([...(correct?.cases ?? [])].filter(([, item]) => item.state === 'passed'));
}

/** 某个错误实现让哪些有效用例失败了 */
export function caughtBy(report: RunReport, implementationId: string): CaseOutcome[] {
  const outcome = report.outcomes.get(implementationId);
  return [...validCases(report)]
    .map(([key]) => outcome?.cases.get(key))
    .filter((item): item is CaseOutcome => item?.state === 'failed');
}
