import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJudgeArgs, secondsOption } from './judge-tools.ts';
import { takeProgressPath, writeProgress } from './progress/write.ts';
import type { CargoRun } from './cargo-log.ts';
import { RUNNER_OPTIONS, type RunnerOptions } from './runner-options.ts';
import { decodeCargoOutput, parseCargoCases, type CargoReport } from './reporters/cargo.ts';

const OMIT = new Set(['.git', 'target', 'node_modules']);
const OUTPUT_LIMIT = 8 * 1024 * 1024;
const RUNNER = fileURLToPath(new URL('./cargo-runner.ts', import.meta.url));
/** 直接运行适配器时用的总时长，和判题的默认值一样 */
const DEFAULT_BUDGET_MS = 120_000;
/** 单条用例的限时占总时长的比例：一条卡住时，还来得及写出结果，多半也够跑完其余的 */
const CASE_SHARE = 0.4;

function copy(source: string, destination: string): void {
  cpSync(source, destination, {
    recursive: true,
    filter(path) {
      if (path !== source && OMIT.has(basename(path))) return false;
      const entry = lstatSync(path);
      if (!entry.isFile() && !entry.isDirectory()) {
        throw new Error(`无法隔离这个文件：${path}（请使用普通文件或目录）`);
      }
      return true;
    },
  });
}

// Cargo 在共享 target 中会把不同临时目录识别成同一个本地包。让副本的时间晚于
// 本次构建，确保 Cargo 每次重编本地包，仍然能复用注册表依赖的构建产物。
function markSourcesDirty(path: string, time: Date): void {
  if (lstatSync(path).isDirectory()) {
    for (const name of readdirSync(path)) markSourcesDirty(join(path, name), time);
  }
  utimesSync(path, time, time);
}

// Rust 1.89 起由标准库提供系统文件锁。更早且支持 edition 2024 的工具链直接用临时缓存。
function makeCacheRunner(runDir: string): string | undefined {
  const source = fileURLToPath(new URL('./cargo-cache.rs', import.meta.url));
  const exe = join(runDir, process.platform === 'win32' ? 'cargo-cache.exe' : 'cargo-cache');
  const result = spawnSync('rustc', ['--edition=2024', source, '-o', exe], {
    cwd: runDir,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error !== undefined) throw result.error;
  if (result.status === 0) return exe;
  if (/unstable library feature `file_lock`/.test(result.stderr)) return undefined;
  throw new Error(`无法准备 Cargo 判题缓存：${result.stderr.trim()}`);
}

async function runCargo(
  stage: string,
  runDir: string,
  cache: string,
  options: RunnerOptions,
): Promise<Pick<CargoReport, 'code' | 'stdout'> & { stderr: string }> {
  const isolated = join(runDir, 'target');
  const cacheRunner = makeCacheRunner(runDir);
  // 用例建的临时目录放进判题的目录里，进程被强制结束也能一起清理
  const temporary = join(runDir, 'tmp');
  mkdirSync(temporary);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TMPDIR: temporary,
    TMP: temporary,
    TEMP: temporary,
    [RUNNER_OPTIONS]: JSON.stringify(options),
    LESSON_TARGET: stage,
    RUST_BACKTRACE: '1',
    CARGO_TERM_QUIET: 'false',
    CARGO_TARGET_DIR: isolated,
    CARGO_BUILD_BUILD_DIR: isolated,
  };
  delete env.RUST_TEST_NOCAPTURE;
  const args = [
    'test',
    '--locked',
    '--test',
    'grade',
    '--color',
    'never',
    '--message-format',
    'json',
    // 只对这一次 cargo 有效，用例里再运行 cargo 不受影响
    '--config',
    `target."cfg(all())".runner=${JSON.stringify([process.execPath, RUNNER])}`,
  ];
  const child = spawn(
    cacheRunner ?? 'cargo',
    cacheRunner === undefined ? args : [cache, isolated, ...args],
    { cwd: stage, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let size = 0;
  const collect = (chunks: Buffer[]) => (chunk: Buffer) => {
    size += chunk.length;
    if (size <= OUTPUT_LIMIT) chunks.push(chunk);
  };
  child.stdout.on('data', collect(stdout));
  child.stderr.on('data', collect(stderr));

  const code = await new Promise<number | null>((res, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    child.once('error', reject);
    child.once('exit', (code) => {
      // 测试启动的服务可能还占着管道，交给外层 CLI 清理整棵进程树。
      timer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        res(code);
      }, 1000);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      res(code);
    });
  });
  if (size > OUTPUT_LIMIT) throw new Error('Cargo 输出过长，没能确认判题结果');
  return {
    code,
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
  };
}

async function main(): Promise<number> {
  const progress = takeProgressPath();
  const args = parseJudgeArgs(process.argv.slice(2), [], ['--case-timeout']);
  const { target, tests, reportPath } = args;
  if (tests === undefined) throw new Error('Cargo 判题需要 {tests} 目录');
  const budgetMs = Number(process.env.LESSON_TIMEOUT_MS) || DEFAULT_BUDGET_MS;
  const deadline = Date.now() + budgetMs;
  const cases = parseCargoCases(readFileSync(join(tests, 'cases.json'), 'utf8'));
  for (const file of [
    join(target, 'Cargo.toml'),
    join(target, 'Cargo.lock'),
    join(tests, 'grade.rs'),
  ]) {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`缺少文件：${file}`);
  }
  // 将副本放在报告旁边，外层判题超时或 Ctrl+C 后也能统一清理。
  const runDir = realpathSync(mkdtempSync(join(dirname(reportPath), 'cargo-')));
  const stage = join(runDir, 'crate');
  const outcomePath = join(runDir, 'cases.json');
  try {
    copy(target, stage);
    copy(tests, join(stage, 'tests'));
    // 用例逐条跑，到时限前会自己停下写出结果；只有编译太久时才等不到
    writeProgress(progress, { type: 'phase', text: '编译' });
    markSourcesDirty(stage, new Date(Date.now() + 24 * 60 * 60 * 1000));
    const { code, stdout, stderr } = await runCargo(
      stage,
      runDir,
      resolve('target', 'lesson-judge'),
      {
        ids: Object.keys(cases),
        outcomePath,
        caseTimeoutMs: secondsOption(args, '--case-timeout', budgetMs * CASE_SHARE),
        deadline,
      },
    );
    const run = existsSync(outcomePath)
      ? (JSON.parse(readFileSync(outcomePath, 'utf8')) as CargoRun)
      : undefined;
    const report: CargoReport = {
      code,
      stdout,
      stderr,
      cases,
      target,
      stage,
      ...(run === undefined ? {} : { run }),
    };
    // 保留 Cargo 的原始输出，由已有的判题视图控制默认和 --verbose 的展示。
    if (stderr !== '') process.stderr.write(stderr);
    const output = decodeCargoOutput(stdout).raw;
    if (output !== '') process.stdout.write(output);
    writeFileSync(reportPath, JSON.stringify(report));
    return code === 0 ? 0 : 1;
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `Cargo 判题未能启动或完成：${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
