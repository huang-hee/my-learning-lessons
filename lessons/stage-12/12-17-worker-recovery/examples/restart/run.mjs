// 用工作台真实的 Go 服务看停机、崩溃和反复崩溃三种情况。只能在 macOS 和 Linux 上运行。
// 服务编译到临时目录，只监听 127.0.0.1，结束后全部删除。
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(
  new URL('../../../../../projects/stage12/task-runner', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'worker-restart-'));
const binary = join(dir, 'task-runner');
const token = randomBytes(16).toString('hex');
const workspaceId = 'workspace-a';
const runId = 'run-restart';
const context = {
  requestId: 'request-restart',
  tenantId: 'tenant-a',
  subjectId: 'operator-a',
  scopes: ['runs:read', 'runs:write'],
};
const headers = {
  'content-type': 'application/json',
  'x-task-token': token,
  'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
};

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

let child;
let origin;

function readJob() {
  return fetch(`${origin}/v1/jobs/${runId}?workspaceId=${workspaceId}`, {
    headers,
    signal: AbortSignal.timeout(2000),
  });
}

async function start() {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  child = spawn(binary, [], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DB_PATH: join(dir, 'tasks.json'),
      TASK_INTERNAL_TOKEN: token,
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error('Go 服务启动失败');
    // 凭据是这次运行随机生成的，别的程序不认识它，会返回 401 或别的内容
    const response = await readJob().catch(() => undefined);
    if (response && [200, 404].includes(response.status)) return;
    await sleep(50);
  }
  throw new Error('Go 服务没有就绪');
}

// #region stop
async function stop(signal) {
  const exited = once(child, 'exit');
  child.kill(signal);
  await exited;
}
// #endregion stop

async function waitFor(...statuses) {
  for (let i = 0; i < 200; i += 1) {
    const { job } = await (await readJob()).json();
    if (statuses.includes(job.status)) return job;
    await sleep(50);
  }
  throw new Error(`任务没有进入 ${statuses.join(' 或 ')}`);
}

function show(title, job) {
  const attempts = job.executions[0].attempts.map((item) => `${item.attempt} ${item.status}`);
  console.log(`${title}\n  任务 ${job.status}；尝试 ${attempts.join('，')}`);
}

try {
  execFileSync('go', ['build', '-o', binary, '.'], { cwd: source, stdio: 'inherit' });
  await start();
  const created = await fetch(`${origin}/v1/jobs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      workspaceId,
      runId,
      traceId: '1'.repeat(32),
      title: '上海住宿超标复核',
      description: '每晚 680 元，超过上限 30 元，请补充说明。',
      scenario: 'slow',
    }),
  });
  if (created.status !== 201) throw new Error(`创建任务失败：HTTP ${created.status}`);
  show('领到任务，正在执行', await waitFor('running'));

  // #region drill
  await stop('SIGTERM');
  await start();
  show('正常停机后重启', await waitFor('running'));

  for (let crash = 1; crash <= 3; crash += 1) {
    await stop('SIGKILL');
    await start();
    show(`第 ${crash} 次崩溃后重启`, await waitFor('running', 'dead_letter'));
  }
  // #endregion drill
} finally {
  if (child && child.exitCode === null && child.signalCode === null) await stop('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
}
