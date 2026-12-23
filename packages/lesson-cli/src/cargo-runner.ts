import { spawn, spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { splitLog, type CargoRun, type CaseRun } from './cargo-log.ts';
import { splitUnsupported } from './reporters/unsupported.ts';
import { RUNNER_OPTIONS, type RunnerOptions } from './runner-options.ts';
import { killProcesses, overLimit, processTree } from './process-tree.ts';

/**
 * Cargo 用它启动编译好的判题程序（cargo.ts 里的 runner 配置），逐条记下用例的输出和怎样结束的。
 * 不让 libtest 截留输出：进程中途没了时，截留的内容跟着丢，学习者就看不到 panic 的原文。
 * 用例一条一条跑，标准输出和标准错误写进同一个文件，两个标记之间的都属于那一条，包括别的线程和异步任务的 panic。
 */

const TICK_MS = 100;
const MEMORY_TICK_MS = 250;
const LOG_LIMIT = 64 * 1024 * 1024;
/** --verbose 时能看到的原始输出，和每条用例保留的输出 */
const ECHO_LIMIT = 200_000;
/** 留给写结果和收尾的时间 */
const MARGIN_MS = 1500;

async function runOnce(
  program: string,
  ids: readonly string[],
  options: RunnerOptions,
  log: string,
): Promise<{ text: string; ending: Pick<CaseRun, 'stopped' | 'elapsedMs' | 'code' | 'signal'> }> {
  const fd = openSync(log, 'w');
  const env = { ...process.env };
  delete env[RUNNER_OPTIONS];
  const child = spawn(program, ['--test-threads=1', '--nocapture', '--exact', ...ids], {
    env,
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  closeSync(fd);
  const exited = new Promise<{ code: number | null; signal: string | null }>((done, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => done({ code, signal }));
  });
  let stopped: CaseRun['stopped'];
  let current = '';
  let started = Date.now();
  let checkedMemory = 0;
  let seen = 0;
  const stop = (reason: CaseRun['stopped']) => {
    stopped = reason;
    killProcesses(processTree(child.pid!));
    child.kill('SIGKILL');
  };
  const timer = setInterval(() => {
    if (stopped !== undefined) return;
    const now = Date.now();
    const size = statSync(log).size;
    if (size > LOG_LIMIT) return stop('output');
    if (size !== seen) {
      seen = size;
      const running = splitLog(readFileSync(log, 'utf8'), ids).at(-1)?.id ?? '';
      if (running !== current) {
        current = running;
        started = now;
      }
    }
    if (now > options.deadline - MARGIN_MS || now - started > options.caseTimeoutMs) {
      return stop('timeout');
    }
    if (now - checkedMemory < MEMORY_TICK_MS) return;
    checkedMemory = now;
    if (overLimit(processTree(child.pid!), options.memoryLimit) !== undefined) stop('memory');
  }, TICK_MS);
  const exit = await exited.finally(() => clearInterval(timer));
  const ending = { ...exit, elapsedMs: Date.now() - started };
  return {
    text: readFileSync(log, 'utf8'),
    ending: stopped === undefined ? ending : { ...ending, stopped },
  };
}

/** 太长时留下开头和结尾：最先的 panic 在前面，怎么结束的在后面 */
function shorten(output: string): string {
  if (output.length <= ECHO_LIMIT) return output;
  const half = ECHO_LIMIT / 2;
  return `${output.slice(0, half)}\n……（中间的输出太多，已省略）\n${output.slice(-half)}`;
}

async function run(program: string, options: RunnerOptions): Promise<CargoRun> {
  const listed = spawnSync(program, ['--list', '--format', 'terse'], { encoding: 'utf8' });
  const names = [...(listed.stdout ?? '').matchAll(/^(\S+): test$/gm)].map(([, name]) => name!);
  const known = new Set(options.ids);
  if (names.length !== known.size || names.some((name) => !known.has(name))) {
    return { listed: names, cases: [] };
  }
  const log = join(dirname(options.outcomePath), 'cases.log');
  const cases: CaseRun[] = [];
  let remaining = names;
  while (remaining.length > 0 && Date.now() < options.deadline - MARGIN_MS) {
    const { text, ending } = await runOnce(program, remaining, options, log);
    process.stdout.write(text.slice(-ECHO_LIMIT));
    const segments = splitLog(text, remaining);
    for (const { id, output, status, reason } of segments) {
      cases.push(
        status === undefined
          ? { id, output: shorten(output), status: 'stopped', ...ending }
          : { id, output: shorten(output), status, ...(reason === undefined ? {} : { reason }) },
      );
    }
    if (segments.length === 0) {
      // 一条都没开始就结束了：记在第一条上，保证每次至少少一条
      cases.push({ id: remaining[0]!, output: shorten(text), status: 'stopped', ...ending });
    }
    const done = new Set(cases.map(({ id }) => id));
    remaining = remaining.filter((id) => !done.has(id));
  }
  return { listed: names, cases };
}

const options = JSON.parse(process.env[RUNNER_OPTIONS] ?? '') as RunnerOptions;
const outcome = await run(process.argv[2]!, options);
writeFileSync(options.outcomePath, JSON.stringify(outcome));
process.exitCode =
  outcome.cases.length === options.ids.length &&
  outcome.cases.every(
    ({ status, reason }) => status === 'ok' || splitUnsupported(reason) !== undefined,
  )
    ? 0
    : 101;
