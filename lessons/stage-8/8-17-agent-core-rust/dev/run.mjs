import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  copyTree,
  listFiles,
  looksLikeNetworkFailure,
  preparing,
  withRunDir,
} from '../../../../packages/lesson-cli/src/judge-tools.ts';
import { parseCargoReport } from '../../../../packages/lesson-cli/src/reporters/cargo.ts';
import { parseJUnitXml } from '../../../../packages/lesson-cli/src/reporters/junit.ts';
import { explainResults, explainSkipped, neverExecuted, PORT_TAKEN } from './explain.mjs';
import { isStopped } from './judge-log.mjs';

// 用法：
//   node run.mjs demo <服务目录>                                编译并启动服务
//   node run.mjs test <服务目录> <契约测试的 cli.ts> <报告路径>    编译并跑契约测试

const [mode, input, runner, report] = process.argv.slice(2);
if (input === undefined || (mode !== 'demo' && mode !== 'test')) {
  throw new Error('需要指定 demo 或 test 及 Rust 服务目录');
}
if (mode === 'test' && (runner === undefined || report === undefined)) {
  throw new Error('判题还需指定契约运行器和 JUnit 报告路径');
}

const target = resolve(input);
const lesson = fileURLToPath(new URL('../', import.meta.url));
const reference = fileURLToPath(new URL('../../../../projects/agent-core/rust', import.meta.url));
const fixedTargets = [
  reference,
  join(lesson, 'starter'),
  ...['step1', 'step2', 'step3'].map((name) => join(lesson, 'examples', 'steps', name)),
];
const inRepo = !relative(
  fileURLToPath(new URL('../../../../', import.meta.url)),
  target,
).startsWith('..');
// 固定快照的包名各不相同，可以共用依赖。学习者副本用自己的编译目录。
const buildDir =
  fixedTargets.includes(target) || !inRepo ? join(lesson, 'target') : join(target, 'target');
const cargoEnv = (dir) => ({
  ...process.env,
  CARGO_TARGET_DIR: join(dir, 'target'),
  CARGO_BUILD_BUILD_DIR: buildDir,
});

let interrupted = false;
let child;
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const interrupt = (signal) => {
  interrupted = true;
  child?.kill(signal);
};
for (const signal of signals) process.on(signal, interrupt);

async function run(command, args, options, translate) {
  if (interrupted) return { code: 1, stdout: '', stderr: '' };
  child = spawn(command, args, { stdio: 'inherit', ...options });
  const output = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) {
    const stream = child[name]?.setEncoding('utf8');
    if (translate === undefined) stream?.on('data', (text) => (output[name] += text));
    else {
      createInterface(stream).on('line', (line) => process[name].write(`${translate(line)}\n`));
    }
  }
  const [code] = await once(child, 'close');
  child = undefined;
  return { code: code ?? 1, ...output };
}

async function demo() {
  const isolated = await mkdtemp(join(tmpdir(), 'mll-agent-rust-demo-'));
  try {
    const { code } = await run('cargo', ['run', '--locked'], {
      cwd: target,
      env: {
        ...cargoEnv(target),
        API_KEYS: 'demo-key',
        HOST: '127.0.0.1',
        DB_PATH: join(isolated, 'agent-core.db'),
      },
    });
    return code;
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
}

/**
 * check:lessons 把参考答案改错后放在仓库外的临时目录里判。它们和参考答案同名，直接共用依赖时
 * Cargo 会分不清两边的产物：换一个包名，再让文件时间晚于上次构建，每次都重新编译这个项目。
 */
function stageVariant(runDir) {
  const stage = join(runDir, 'crate');
  copyTree(target, stage);
  for (const file of ['Cargo.toml', 'Cargo.lock']) {
    const path = join(stage, file);
    const text = readFileSync(path, 'utf8');
    writeFileSync(
      path,
      text.replace('name = "agent-core-rust"', 'name = "agent-core-rust-variant"'),
    );
  }
  const later = new Date(Date.now() + 24 * 60 * 60 * 1000);
  for (const file of listFiles(stage)) utimesSync(join(stage, file), later, later);
  return stage;
}

/** 编译服务。成功时返回可执行文件的位置，失败时写出判题报告并返回 undefined。 */
async function build(stage) {
  const compile = () =>
    run('cargo', ['build', '--locked', '--message-format=json'], {
      cwd: stage,
      env: cargoEnv(stage),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  // 第一次要编译全部依赖，之后只重编译这个项目
  const { code, stdout, stderr } = existsSync(join(buildDir, 'debug'))
    ? await compile()
    : await preparing('正在编译依赖，只有第一次需要，不计入判题限时……', compile);
  if (interrupted) return undefined;
  process.stderr.write(stderr);

  if (code !== 0) {
    if (looksLikeNetworkFailure(stderr)) {
      const environment = `Cargo 下载依赖失败，检查网络后重试。\n${stderr.trim().split('\n').slice(-6).join('\n')}`;
      writeFileSync(report, JSON.stringify({ results: [], environment }));
    } else if (stdout.includes('"level":"error"')) {
      const results = parseCargoReport({ code, stdout, cases: {}, target, stage });
      writeFileSync(report, JSON.stringify({ results }));
    }
    return undefined;
  }
  const binary = stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line))
    .findLast(
      (event) => event.reason === 'compiler-artifact' && event.target.kind.includes('bin'),
    )?.executable;
  if (typeof binary !== 'string') throw new Error('Cargo 未生成服务可执行文件');
  return binary;
}

/**
 * 按步骤顺序分批跑，前面的批次说明后面的不用跑时就停下来。
 * Vitest 自己先跑最慢的文件，一次全跑时，学习者会先看到还没做到的那几步。
 */
const BATCHES = [/^(0[0-3]|08-cors)/, /^(04|06)-/, /^08-(auth|idempotency)/, /^0[57]/];
/** 任务不执行时，这一批一条都不会通过，每条还都要等到排队的时限 */
const NEEDS_EXECUTION = BATCHES.length - 1;
/**
 * 就绪的上限。程序已经编译好，正常不到一秒就开始监听。
 * 学习者目录里写的是两分钟，那是给 cargo run 第一次编译留的。
 */
const STARTUP_TIMEOUT_MS = 15_000;
/** 不会有这个名字的用例：只收集名字，不运行，也不启动服务 */
const NAMES_ONLY = '--testNamePattern=^$';

function contract() {
  return withRunDir(report, async (runDir) => {
    const binary = await build(inRepo ? target : stageVariant(runDir));
    if (binary === undefined) return 1;

    // 每次判题只编译一次，启动及重启时由契约运行器直接启动这份可执行文件。
    const executable = join(runDir, basename(binary));
    await copyFile(binary, executable);
    const config = JSON.parse(await readFile(join(target, 'agent-core.json'), 'utf8'));
    // 服务经 serve.mjs 启动：它记下标准错误和退出码，没满足的要求能附上服务端的报错
    const start = [process.execPath, join(lesson, 'dev', 'serve.mjs'), executable];
    await writeFile(
      join(runDir, 'agent-core.json'),
      JSON.stringify({ ...config, start, cwd: '.', startupTimeoutMs: STARTUP_TIMEOUT_MS }),
    );

    const files = readdirSync(join(dirname(runner), '..', 'tests')).filter((name) =>
      name.endsWith('.test.ts'),
    );
    const unlisted = files.filter((name) => !BATCHES.some((batch) => batch.test(name)));
    if (unlisted.length > 0) throw new Error(`契约测试有没排进批次的文件：${unlisted.join('、')}`);

    const runTests = async (names, ...options) => {
      const part = join(runDir, `report-${names[0]}.xml`);
      await run(
        process.execPath,
        [
          ...[runner, '--target', runDir, '--junit', part, '--'],
          ...names.map((name) => `tests/${name}`),
          // 用例大部分时间在等定时器，同时跑 5 个文件；不设时按 CPU 核数，十几个服务会一起启动
          ...['--maxWorkers=5', `--config=${join(lesson, 'dev', 'contract.config.mjs')}`],
          ...[`--reporter=${join(lesson, 'dev', 'contract-reporter.mjs')}`, ...options],
        ],
        { env: { ...process.env, MLL_JUDGE_DIR: runDir }, stdio: ['ignore', 'pipe', 'pipe'] },
        portsAreOurs,
      );
      return existsSync(part) ? parseJUnitXml(portsAreOurs(readFileSync(part, 'utf8'))) : undefined;
    };

    const results = [];
    let skipReason;
    for (const [index, batch] of BATCHES.entries()) {
      const names = files.filter((name) => batch.test(name));
      if (skipReason !== undefined) {
        const skipped = await runTests(names, NAMES_ONLY);
        if (skipped === undefined) return 1;
        results.push(...explainSkipped(skipped, skipReason));
        continue;
      }
      const part = await runTests(names);
      if (interrupted || part === undefined) return 1;
      const explained = explainResults(part, runDir, results);
      results.push(...explained);
      if (isStopped(runDir)) skipReason = 'stopped';
      else if (index === 0 && neverReady(explained)) skipReason = 'notStarted';
      else if (index === NEEDS_EXECUTION - 1 && neverExecuted(results)) skipReason = 'notExecuted';
    }
    writeFileSync(report, JSON.stringify({ results }));
    return results.every((result) => result.passed) ? 0 : 1;
  });
}

/**
 * 契约测试每次都换一个空闲端口，撞上别的程序会自己重试。服务还说端口被占，是它没有用给它的端口。
 * 判题工具看到英文原文会当成电脑的问题，所以换成中文。
 */
function portsAreOurs(text) {
  return text.replace(/address already in use/gi, PORT_TAKEN);
}

/** 第一批里大半的测试文件都没等到服务就绪 */
function neverReady(results) {
  return results.filter(({ loadFailed }) => loadFailed === true).length >= 3;
}

try {
  process.exitCode = mode === 'demo' ? await demo() : await contract();
} catch (error) {
  console.error(`无法启动课程命令：${error.message}`);
  process.exitCode = 1;
} finally {
  for (const signal of signals) process.off(signal, interrupt);
}
