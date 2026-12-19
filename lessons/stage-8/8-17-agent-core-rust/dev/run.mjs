import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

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
const targetDir = join(target, 'target');
const env = {
  ...process.env,
  CARGO_TARGET_DIR: targetDir,
  // 固定快照的包名各不相同，可以共用依赖。学习者副本用自己的编译目录。
  CARGO_BUILD_BUILD_DIR: fixedTargets.includes(target) ? join(lesson, 'target') : targetDir,
};

let interrupted = false;
let child;
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const interrupt = (signal) => {
  interrupted = true;
  child?.kill(signal);
};
for (const signal of signals) process.on(signal, interrupt);

async function run(command, args, cwd, childEnv, onLine) {
  child = spawn(command, args, {
    cwd,
    env: childEnv,
    stdio: ['ignore', onLine === undefined ? 'inherit' : 'pipe', 'inherit'],
  });
  const output = child.stdout;
  const [[code]] = await Promise.all([
    once(child, 'close'),
    (async () => {
      if (output === null) return;
      for await (const line of createInterface({ input: output })) onLine(line);
    })(),
  ]);
  child = undefined;
  return code ?? 1;
}

async function demo() {
  const isolated = await mkdtemp(join(tmpdir(), 'mll-agent-rust-demo-'));
  try {
    if (interrupted) return 1;
    return await run('cargo', ['run', '--locked'], target, {
      ...env,
      API_KEYS: 'demo-key',
      HOST: '127.0.0.1',
      DB_PATH: join(isolated, 'agent-core.db'),
    });
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
}

async function contract() {
  let binary;
  const compiled = await run(
    'cargo',
    ['build', '--locked', '--message-format=json-render-diagnostics'],
    target,
    env,
    (line) => {
      const event = JSON.parse(line);
      if (event.reason === 'compiler-artifact' && event.target.kind.includes('bin')) {
        binary = event.executable;
      }
      if (event.reason === 'compiler-message' && event.message.rendered) {
        process.stderr.write(event.message.rendered);
      }
    },
  );
  if (compiled !== 0 || interrupted) return compiled;
  if (typeof binary !== 'string') throw new Error('Cargo 未生成服务可执行文件');

  // 每次判题只编译一次，启动及重启时由契约运行器直接启动这份可执行文件。
  const isolated = await mkdtemp(join(tmpdir(), 'mll-agent-rust-'));
  try {
    const config = JSON.parse(await readFile(join(target, 'agent-core.json'), 'utf8'));
    const executable = join(isolated, basename(binary));
    await copyFile(binary, executable);
    await writeFile(
      join(isolated, 'agent-core.json'),
      JSON.stringify({ ...config, start: [executable], cwd: '.' }),
    );
    return await run(
      process.execPath,
      [runner, '--target', isolated, '--junit', report],
      undefined,
      env,
    );
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
}

try {
  process.exitCode = mode === 'demo' ? await demo() : await contract();
} catch (error) {
  console.error(`无法启动课程命令：${error.message}`);
  process.exitCode = 1;
} finally {
  for (const signal of signals) process.off(signal, interrupt);
}
