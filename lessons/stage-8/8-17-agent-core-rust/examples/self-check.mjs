import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

// 用法（仓库根目录）：node lessons/stage-8/8-17-agent-core-rust/examples/self-check.mjs workspace/8.17
// 检查契约测试看不出来的三点。改动只发生在临时目录的副本里。

const project = resolve(process.argv[2] ?? 'workspace/8.17');
const temp = mkdtempSync(join(tmpdir(), 'agent-core-self-check-'));
const running = new Set();
// 收下请求、一直不回答的模型，让任务停在执行中
const model = createServer(() => {});

try {
  const binary = build();
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  report('数据库等锁时，不碰数据库的请求照常返回', await checkBlocking(binary));
  report('执行任务的代码 panic 后，任务以 internal_error 结束', await checkPanic(binary));
  if (process.platform !== 'win32') {
    report('收到停机信号后，事件流立即结束', await checkShutdown(binary));
  }
} finally {
  for (const child of running) child.kill('SIGKILL');
  model.closeAllConnections();
  model.close();
  rmSync(temp, { recursive: true, force: true });
}

function report(title, problem) {
  console.log(problem === undefined ? `✓ ${title}` : `✗ ${title}\n    ${problem}`);
  if (problem !== undefined) process.exitCode = 1;
}

/** 复制一份项目，让模型客户端在设了 SELF_CHECK_PANIC 时 panic，再编译 */
function build() {
  const copy = join(temp, 'crate');
  cpSync(join(project, 'src'), join(copy, 'src'), { recursive: true });
  for (const file of ['Cargo.toml', 'Cargo.lock']) {
    const text = readFileSync(join(project, file), 'utf8');
    // 换一个包名，和原来的项目共用依赖时不会互相覆盖
    writeFileSync(join(copy, file), text.replace(/"agent-core-rust[\w-]*"/, '"agent-core-check"'));
  }
  const path = join(copy, 'src', 'model.rs');
  const source = readFileSync(path, 'utf8');
  const start = 'async_stream::try_stream! {';
  if (!source.includes(start)) throw new Error('src/model.rs 改过，找不到插入 panic 的位置');
  const panic = 'if std::env::var_os("SELF_CHECK_PANIC").is_some() { panic!("自检") }';
  writeFileSync(path, source.replace(start, `${start}\n${panic}`));

  const { status } = spawnSync('cargo', ['build', '--locked', '--quiet'], {
    cwd: copy,
    stdio: 'inherit',
    env: {
      ...process.env,
      CARGO_TARGET_DIR: join(temp, 'target'),
      CARGO_BUILD_BUILD_DIR: join(project, 'target'),
    },
  });
  if (status !== 0) throw new Error('项目没有编译通过');
  return join(
    temp,
    'target',
    'debug',
    `agent-core-check${process.platform === 'win32' ? '.exe' : ''}`,
  );
}

async function start(binary, name, extraEnv = {}) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');

  const dbPath = join(temp, `${name}.db`);
  const child = spawn(binary, {
    stdio: 'ignore',
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DB_PATH: dbPath,
      API_KEYS: 'self-check',
      LLM_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`,
      // 只留两条线程跑异步任务，占住它们，整个服务就停下来
      TOKIO_WORKER_THREADS: '2',
      ...extraEnv,
    },
  });
  running.add(child);
  child.once('exit', () => running.delete(child));
  const request = (path, options) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { Authorization: 'Bearer self-check' },
      signal: AbortSignal.timeout(10_000),
      ...options,
    });
  for (let tries = 0; tries < 100; tries += 1) {
    if (
      await request('/healthz').then(
        (response) => response.ok,
        () => false,
      )
    ) {
      return { child, dbPath, request };
    }
    await sleep(100);
  }
  throw new Error('服务 10 秒内没有就绪');
}

async function createRun(request) {
  const response = await request('/v1/runs', { method: 'POST', body: '{"input":"自检"}' });
  return (await response.json()).run.id;
}

async function checkBlocking(binary) {
  const { child, dbPath, request } = await start(binary, 'blocking');
  // 从外面占住数据库的写锁，服务的写入都要等
  const outside = new DatabaseSync(dbPath);
  outside.exec('BEGIN EXCLUSIVE');
  const writes = Array.from({ length: 8 }, () => createRun(request).catch(() => undefined));
  await sleep(300);
  const from = performance.now();
  // 没有密钥，鉴权就拒绝了，不查数据库
  const answered = request('/v1/notes', { headers: {} }).then(() => performance.now() - from);
  await sleep(1500);
  outside.exec('ROLLBACK');
  outside.close();
  const waited = Math.round(await answered);
  await Promise.all(writes);
  child.kill('SIGKILL');
  return waited < 1000
    ? undefined
    : `等了 ${waited} 毫秒，直到锁放开才返回：数据库操作占住了运行时的线程，要放进 spawn_blocking`;
}

async function checkPanic(binary) {
  const { child, request } = await start(binary, 'panic', { SELF_CHECK_PANIC: '1' });
  const id = await createRun(request);
  await sleep(1500);
  const { run } = await (await request(`/v1/runs/${id}`)).json();
  child.kill('SIGKILL');
  return run.error?.code === 'internal_error'
    ? undefined
    : `过了 1.5 秒，任务还是 ${run.status}：spawn_run 没有接住 execute 的 panic`;
}

async function checkShutdown(binary) {
  const { child, request } = await start(binary, 'shutdown');
  const id = await createRun(request);
  const stream = await request(`/v1/runs/${id}/events`);
  const ended = stream.text().catch(() => undefined);
  await sleep(300);
  const from = performance.now();
  child.kill('SIGTERM');
  await ended;
  const waited = Math.round(performance.now() - from);
  return waited < 1000
    ? undefined
    : `等了 ${waited} 毫秒，靠 main.rs 的兜底时限才断开：event_stream 没有等 app.shutdown`;
}
