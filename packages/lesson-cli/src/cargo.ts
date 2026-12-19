import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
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
import { decodeCargoOutput, parseCargoCases, type CargoReport } from './reporters/cargo.ts';

const OMIT = new Set(['.git', 'target', 'node_modules']);
const OUTPUT_LIMIT = 8 * 1024 * 1024;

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
): Promise<Pick<CargoReport, 'code' | 'stdout'> & { stderr: string }> {
  const isolated = join(runDir, 'target');
  const cacheRunner = makeCacheRunner(runDir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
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
    '--',
    '--test-threads=1',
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
  const [targetArg, testsArg, reportArg] = process.argv.slice(2);
  if (!targetArg || !testsArg || !reportArg) {
    throw new Error('Cargo 判题需要 {target}、{tests} 和 {report} 三个路径');
  }
  const target = realpathSync(targetArg);
  const tests = realpathSync(testsArg);
  const reportPath = resolve(reportArg);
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
  try {
    copy(target, stage);
    copy(tests, join(stage, 'tests'));
    markSourcesDirty(stage, new Date(Date.now() + 24 * 60 * 60 * 1000));
    const { code, stdout, stderr } = await runCargo(
      stage,
      runDir,
      resolve('target', 'lesson-judge'),
    );
    const report: CargoReport = { code, stdout, cases, target, stage };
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
