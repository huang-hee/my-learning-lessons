import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { createServer as createSocketServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startMockLlm } from '../../packages/mock-llm/src/index.ts';
import {
  createProcessFixture,
  policyPath,
  startMockServices,
  testAudience,
} from './edge-test-fixtures.mjs';

const stage = import.meta.dirname;
const projects = dirname(stage);
const host = '127.0.0.1';
const edgeTarget = resolve(process.env.CARGO_TARGET_DIR || join(stage, 'target', 'edge-http'));

const key = () => randomBytes(24).toString('hex');
const address = (port) => `http://${host}:${port}`;

async function listen(server, port = 0) {
  const ready = once(server, 'listening');
  server.listen(port, host);
  await ready;
  return server.address().port;
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections?.();
  });
}

export async function freePort() {
  const server = createSocketServer();
  const port = await listen(server);
  await closeServer(server);
  return port;
}

function startChild(label, command, args, env, cwd) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  let logs = '';
  const capture = (chunk) => {
    logs = (logs + chunk).slice(-10_000);
  };
  child.stdout.setEncoding('utf8').on('data', capture);
  child.stderr.setEncoding('utf8').on('data', capture);
  const finished = once(child, 'close').catch((error) => [null, error.message]);

  function kill(signal) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform === 'win32') child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }

  return {
    label,
    finished,
    error: (summary) => new Error(`${label}${summary}\n${logs.trim()}`),
    async stop() {
      kill('SIGTERM');
      const timer = setTimeout(() => kill('SIGKILL'), 1500);
      try {
        await finished;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

async function untilReady(child, signal, probe) {
  const attempt = new AbortController();
  const deadline = AbortSignal.any([signal, attempt.signal, AbortSignal.timeout(15_000)]);
  const exited = child.finished.then(([code, reason]) => {
    throw child.error(`提前退出（${reason ?? code}）`);
  });
  async function poll() {
    while (!deadline.aborted) {
      try {
        if (await probe(deadline)) return;
      } catch {
        // 监听开始前，探针可能暂时连接不上。
      }
      await delay(60, undefined, { signal: deadline }).catch(() => {});
    }
    signal.throwIfAborted();
    throw child.error('未在时限内就绪');
  }
  try {
    await Promise.race([exited, poll()]);
  } finally {
    attempt.abort();
  }
}

async function readyHttp(child, base, signal, path = '/healthz', matches = () => true) {
  await untilReady(child, signal, async (deadline) => {
    const response = await fetch(base + path, { signal: deadline, redirect: 'error' });
    return response.ok && matches(await response.text());
  });
}

async function buildTaskRunner(dataDir, signal) {
  signal.throwIfAborted();
  const binary = join(dataDir, process.platform === 'win32' ? 'task-runner.exe' : 'task-runner');
  const build = startChild(
    'Go Task Runner（构建）',
    'go',
    ['build', '-o', binary, '.'],
    { GOTOOLCHAIN: 'local' },
    join(stage, 'task-runner'),
  );
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const waiting = new AbortController();
  try {
    const result = await Promise.race([
      build.finished,
      once(deadline, 'abort', { signal: waiting.signal }),
    ]);
    if (deadline.aborted) {
      await build.stop();
      signal.throwIfAborted();
      throw build.error('未在时限内构建完成');
    }
    const [code, reason] = result;
    if (code !== 0) throw build.error(`构建失败（${reason ?? code}）`);
  } finally {
    waiting.abort();
  }
  return binary;
}

function startNode(label, entry, env, args = [], cwd = stage) {
  return startChild(label, process.execPath, [entry, ...args], env, cwd);
}

// 让 HTTP 请求由实例 A 处理，WebSocket 升级由实例 B 处理。
async function splitGateway(httpBase, websocketBase) {
  const sockets = new Set();
  function track(socket) {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  }

  const server = createServer((incoming, outgoing) => {
    const remote = request(httpBase + incoming.url, {
      method: incoming.method,
      headers: incoming.headers,
    });
    remote.on('response', (response) => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    remote.on('error', () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(502).end();
    });
    outgoing.on('close', () => remote.destroy());
    incoming.pipe(remote);
  });

  server.on('connection', track);
  server.on('upgrade', (incoming, client, clientHead) => {
    const remote = request(websocketBase + incoming.url, { headers: incoming.headers });
    const forward = (response) => {
      client.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n`);
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        client.write(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`);
      }
      client.write('\r\n');
    };
    remote.on('response', (response) => {
      forward(response);
      response.resume();
      client.end();
    });
    remote.on('upgrade', (response, upstream, upstreamHead) => {
      track(upstream);
      forward(response);
      client.write(upstreamHead);
      upstream.write(clientHead);
      upstream.on('error', () => client.destroy());
      upstream.once('close', () => client.destroy());
      client.once('close', () => upstream.destroy());
      client.pipe(upstream).pipe(client);
    });
    remote.on('error', () => client.destroy());
    client.on('error', () => remote.destroy());
    client.once('close', () => remote.destroy());
    remote.end();
  });

  const port = await listen(server);
  return {
    address: address(port),
    async stop() {
      const closed = closeServer(server);
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}

export async function startStack(signal, { origin, distributed = false } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'mll-stage12-'));
  const rust = createProcessFixture(AbortSignal.any([signal, AbortSignal.timeout(300_000)]));
  const cleanups = [() => rm(dataDir, { recursive: true, force: true }), () => rust.close()];
  const children = new Set();
  const configured = {
    HOST: host,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  const demoKey = key();
  const readKey = key();
  const upstreamKey = key();
  const internalToken = key();
  const knowledgeToken = key();
  const taskToken = key();
  const taskDbPath = join(dataDir, 'tasks.json');
  const agentDbPath = join(dataDir, 'agent.sqlite');
  let closing;

  function manage(child) {
    children.add(child);
    cleanups.push(child.stop);
    return child;
  }

  function close() {
    closing ??= (async () => {
      const failures = [];
      for (const cleanup of cleanups.reverse()) {
        try {
          await cleanup();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length) throw new AggregateError(failures, '清理工作台服务失败');
    })();
    return closing;
  }

  try {
    const sidecarBinary = await rust.build(
      join(projects, 'edge-policy-rust'),
      'policy-sidecar',
      edgeTarget,
    );
    const edgeBinary = await rust.build(
      join(projects, 'edge-gateway', 'rust'),
      'edge-gateway-rust',
      edgeTarget,
    );
    const taskBinary = await buildTaskRunner(dataDir, signal);
    const llm = await startMockLlm();
    cleanups.push(() => llm.close());
    const agentPort = await freePort();
    const agentBase = address(agentPort);
    async function startAgent() {
      const child = manage(
        startNode('Agent Core', join(projects, 'agent-core/node/src/main.ts'), {
          ...configured,
          PORT: String(agentPort),
          API_KEYS: upstreamKey,
          DB_PATH: agentDbPath,
          LLM_BASE_URL: llm.baseUrl,
          LLM_API_KEY: '',
          LLM_MODEL: 'mock',
          LLM_TIMEOUT_MS: '30000',
        }),
      );
      await readyHttp(child, agentBase, signal);
      return child;
    }
    let agent = await startAgent();
    let redisUrl = distributed ? process.env.REDIS_URL?.trim() || '' : '';
    const redisPrefix = `mll-stage12:${key()}:`;
    if (distributed && !redisUrl) {
      const port = await freePort();
      redisUrl = `redis://${host}:${port}`;
      manage(
        startChild('Redis', 'redis-server', [
          '--bind',
          host,
          '--port',
          String(port),
          '--save',
          '',
          '--appendonly',
          'no',
          '--protected-mode',
          'yes',
          '--dir',
          dataDir,
        ]),
      );
    }
    const gatewayPort = await freePort();
    const gatewayUrl = address(gatewayPort);
    async function startGateway(port) {
      const child = manage(
        startNode('Realtime Gateway', join(projects, 'realtime-gateway/node/src/main.ts'), {
          ...configured,
          PORT: String(port),
          API_KEYS: upstreamKey,
          UPSTREAM_URL: agentBase,
          ALLOWED_ORIGINS: gatewayUrl,
          REDIS_URL: redisUrl,
          REDIS_PREFIX: redisPrefix,
          UPSTREAM_RETRY_MS: '200',
        }),
      );
      await readyHttp(child, address(port), signal);
      if (distributed) {
        await readyHttp(child, address(port), signal, '/metrics', (body) =>
          /^gateway_redis_connected 1$/m.test(body),
        );
      }
      return child;
    }
    await startGateway(gatewayPort);
    let realtimeUrl = gatewayUrl;
    if (distributed) {
      const secondGatewayPort = await freePort();
      await startGateway(secondGatewayPort);
      realtimeUrl = manage(await splitGateway(gatewayUrl, address(secondGatewayPort))).address;
    }
    const knowledgePort = await freePort();
    const knowledgeUrl = address(knowledgePort);
    const knowledge = manage(
      startChild(
        'Python Knowledge Service',
        'python3',
        ['-B', 'server.py'],
        {
          ...configured,
          PORT: String(knowledgePort),
          DB_PATH: join(dataDir, 'knowledge.sqlite'),
          KNOWLEDGE_INTERNAL_TOKEN: knowledgeToken,
        },
        join(stage, 'knowledge'),
      ),
    );
    await readyHttp(knowledge, knowledgeUrl, signal);
    const taskPort = await freePort();
    const taskUrl = address(taskPort);
    const tasks = manage(
      startChild('Go Task Runner', taskBinary, [], {
        ...configured,
        PORT: String(taskPort),
        DB_PATH: taskDbPath,
        TASK_INTERNAL_TOKEN: taskToken,
      }),
    );
    await readyHttp(tasks, taskUrl, signal, '/healthz', (body) => JSON.parse(body).ok === true);
    const bffPort = await freePort();
    const bffUrl = address(bffPort);
    async function startBff() {
      const child = manage(
        startNode('Node BFF', join(stage, 'bff/src/main.ts'), {
          ...configured,
          PORT: String(bffPort),
          DB_PATH: join(dataDir, 'bff.sqlite'),
          BFF_INTERNAL_TOKEN: internalToken,
          AGENT_URL: agentBase,
          REALTIME_URL: realtimeUrl,
          UPSTREAM_API_KEY: upstreamKey,
          KNOWLEDGE_URL: knowledgeUrl,
          KNOWLEDGE_INTERNAL_TOKEN: knowledgeToken,
          TASK_URL: taskUrl,
          TASK_INTERNAL_TOKEN: taskToken,
          ALLOWED_ORIGINS: origin,
        }),
      );
      await readyHttp(child, bffUrl, signal);
      return child;
    }
    let bff = await startBff();
    const sidecarPort = await freePort();
    const sidecarUrl = address(sidecarPort);
    const sidecar = manage(
      startChild('Policy Sidecar', sidecarBinary, [], {
        POLICY_HOST: host,
        POLICY_PORT: String(sidecarPort),
        ALLOWED_ORIGINS: origin,
        POLICY_RATE_LIMIT: '1000',
        POLICY_WEBHOOK_SECRET: key(),
      }),
    );
    await readyHttp(sidecar, sidecarUrl, signal);
    const oidc = await startMockServices(sidecarUrl);
    cleanups.push(() => oidc.close());
    const edgePort = await freePort();
    const edgeUrl = address(edgePort);
    const edge = manage(
      startChild('Rust Edge', edgeBinary, [], {
        ...configured,
        PORT: String(edgePort),
        API_KEYS: readKey,
        G2_DEMO_KEY: demoKey,
        POLICY_URL: sidecarUrl + policyPath,
        BFF_URL: bffUrl,
        BFF_INTERNAL_TOKEN: internalToken,
        OIDC_ISSUER: oidc.issuer,
        OIDC_AUDIENCE: testAudience,
        OIDC_JWKS_URL: oidc.jwksUrl,
      }),
    );
    await readyHttp(edge, edgeUrl, signal);

    return {
      address: edgeUrl,
      agentDbPath,
      demoKey,
      readKey,
      token: oidc.token,
      taskRunner: { address: taskUrl, token: taskToken, dbPath: taskDbPath },
      close,
      async restartAgent() {
        await agent.stop();
        children.delete(agent);
        agent = await startAgent();
      },
      async restartBff() {
        await bff.stop();
        children.delete(bff);
        bff = await startBff();
      },
      async waitForExit() {
        const entries = [...children].filter((child) => child.finished);
        await Promise.race(
          entries.map((child) =>
            child.finished.then(([code, reason]) => {
              throw child.error(`已退出（${reason ?? code}）`);
            }),
          ),
        );
      },
    };
  } catch (error) {
    await close().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }
}

export async function startWeb(edgeUrl, port, signal) {
  const web = join(stage, 'web');
  const require = createRequire(join(web, 'package.json'));
  const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  const origin = address(port);
  const viteChild = startNode(
    'Vite',
    vite,
    { EDGE_URL: edgeUrl },
    ['--host', host, '--port', String(port), '--strictPort'],
    web,
  );
  try {
    await readyHttp(viteChild, origin, signal, '/');
    return { origin, ...viteChild };
  } catch (error) {
    await viteChild.stop();
    throw error;
  }
}
