// 在本机启动工作台的四个真实服务：Agent Core、实时网关、BFF 和 Go 执行器，模型用模拟模型。
// 省去 Rust Edge 和网页，由脚本直接调用 BFF。只监听 127.0.0.1，数据放在临时目录，结束后删除。
// 只能在 macOS 和 Linux 上运行：Go 执行器用到的文件锁在 Windows 上没有。
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const projects = fileURLToPath(new URL('../../../../../projects', import.meta.url));
const mockModel = new URL('../../../../../packages/mock-llm/src/index.ts', import.meta.url);
export const logs = join(import.meta.dirname, 'logs');

const secret = () => randomBytes(24).toString('hex');
const keys = { agent: secret(), bff: secret(), task: secret() };

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

export async function startServices() {
  const dir = mkdtempSync(join(tmpdir(), 'task-incident-'));
  const binary = join(dir, 'task-runner');
  mkdirSync(logs, { recursive: true });
  const running = new Set();
  let model;

  // #region 收日志
  function run(name, command, args, env) {
    const file = createWriteStream(join(logs, `${name}.log`), { flags: 'a' });
    const child = spawn(command, args, {
      env: { ...process.env, HOST: '127.0.0.1', ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.pipe(file);
    running.add(child);
    child.once('exit', () => running.delete(child));
    return child;
  }
  // #endregion 收日志

  // 每个服务都用这次运行随机生成的凭据来探测，别的程序占了端口也不会认错。
  async function ready(name, child, probe) {
    for (let i = 0; i < 200; i += 1) {
      if (child.exitCode !== null) throw new Error(`${name} 启动失败，见 ${logs}`);
      if (await probe().catch(() => false)) return;
      await sleep(50);
    }
    throw new Error(`${name} 没有就绪`);
  }

  async function stop(child) {
    if (!running.has(child)) return;
    const exited = once(child, 'exit');
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    child.kill('SIGTERM');
    await exited;
    clearTimeout(timer);
  }

  async function close() {
    await Promise.all([...running].map(stop));
    await model?.close();
    rmSync(dir, { recursive: true, force: true });
  }

  try {
    execFileSync('go', ['build', '-o', binary, '.'], {
      cwd: join(projects, 'stage12/task-runner'),
      stdio: 'inherit',
    });
    const { startMockLlm } = await import(mockModel);
    model = await startMockLlm();

    const agentPort = await freePort();
    const agentUrl = `http://127.0.0.1:${agentPort}`;
    const agent = run('agent', process.execPath, [join(projects, 'agent-core/node/src/main.ts')], {
      PORT: String(agentPort),
      API_KEYS: keys.agent,
      DB_PATH: join(dir, 'agent.sqlite'),
      LLM_BASE_URL: model.baseUrl,
      LLM_API_KEY: '',
      LLM_MODEL: 'mock',
    });
    await ready('Agent Core', agent, async () => {
      const headers = { authorization: `Bearer ${keys.agent}` };
      return (await fetch(`${agentUrl}/v1/runs/not-exist`, { headers })).status === 404;
    });

    const gatewayPort = await freePort();
    const gatewayUrl = `http://127.0.0.1:${gatewayPort}`;
    const gateway = run(
      'gateway',
      process.execPath,
      [join(projects, 'realtime-gateway/node/src/main.ts')],
      { PORT: String(gatewayPort), API_KEYS: keys.agent, UPSTREAM_URL: agentUrl, REDIS_URL: '' },
    );
    await ready('实时网关', gateway, async () => (await fetch(`${gatewayUrl}/healthz`)).ok);

    const taskPort = await freePort();
    const taskUrl = `http://127.0.0.1:${taskPort}`;
    let runner;
    async function startRunner() {
      runner = run('go', binary, [], {
        PORT: String(taskPort),
        DB_PATH: join(dir, 'tasks.json'),
        TASK_INTERNAL_TOKEN: keys.task,
      });
      const caller = {
        requestId: 'probe',
        tenantId: 'probe',
        subjectId: 'probe',
        scopes: ['runs:read'],
      };
      const headers = {
        'x-task-token': keys.task,
        'x-edge-context': Buffer.from(JSON.stringify(caller)).toString('base64url'),
      };
      await ready('Go 执行器', runner, async () => {
        const response = await fetch(`${taskUrl}/v1/jobs/none?workspaceId=none`, { headers });
        return response.status === 404;
      });
    }
    await startRunner();

    const bffPort = await freePort();
    const bff = run('bff', process.execPath, [join(projects, 'stage12/bff/src/main.ts')], {
      PORT: String(bffPort),
      DB_PATH: join(dir, 'bff.sqlite'),
      AGENT_URL: agentUrl,
      REALTIME_URL: gatewayUrl,
      UPSTREAM_API_KEY: keys.agent,
      BFF_INTERNAL_TOKEN: keys.bff,
      TASK_URL: taskUrl,
      TASK_INTERNAL_TOKEN: keys.task,
    });

    // #region 调用 BFF
    async function call(path, { method = 'GET', body, traceparent, key } = {}) {
      const context = {
        requestId: `request-${randomBytes(4).toString('hex')}`,
        tenantId: 'tenant-a',
        subjectId: 'operator-a',
        scopes: ['runs:read', 'runs:write', 'approvals:write'],
        traceparent,
      };
      const response = await fetch(`http://127.0.0.1:${bffPort}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-edge-token': keys.bff,
          'x-edge-context': Buffer.from(JSON.stringify(context)).toString('base64url'),
          ...(key && { 'idempotency-key': key }),
        },
        body: body && JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`BFF ${path} 返回 HTTP ${response.status}`);
      return response.json();
    }
    // #endregion 调用 BFF
    await ready('BFF', bff, async () => (await call('/v1/workspaces')).workspaces !== undefined);

    return { call, close, startRunner, stopRunner: () => stop(runner) };
  } catch (error) {
    await close();
    throw error;
  }
}
