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
import { confirmOwner } from '../../packages/lesson-kit/src/ports/index.ts';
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
const enterpriseDir = join(stage, 'enterprise');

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
  const secrets = Object.entries(env ?? {})
    .filter(([name, value]) => value && /(?:TOKEN|SECRET|(?:API|DEMO)_KEYS?|REDIS_URL)$/.test(name))
    .map(([, value]) => value);

  function kill(signal) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform === 'win32') child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch (error) {
      // EPERM：macOS 上组里只剩已经退出、等着回收的进程时会这样报，和 ESRCH 一样当作已结束
      if (error.code !== 'ESRCH' && error.code !== 'EPERM') throw error;
    }
  }

  return {
    label,
    pid: child.pid,
    finished,
    error: (summary) => {
      const message = secrets.reduce(
        (output, secret) => output.replaceAll(secret, '[已隐藏]'),
        logs.trim(),
      );
      return new Error(`${label}${summary}\n${message}`);
    },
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
  // 端口放掉到服务监听之间可能被别的程序占走，那时回答的是它：不查的话后面的核对会一条条失败，看不出原因
  try {
    confirmOwner(Number(new URL(base).port), child.pid);
  } catch (error) {
    throw child.error(`：${error.message}`);
  }
}

async function buildService(label, command, args, env, cwd, signal, timeout = 120_000) {
  signal.throwIfAborted();
  const build = startChild(`${label}（构建）`, command, args, env, cwd);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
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
}

function startNode(label, entry, env, args = [], cwd = stage) {
  return startChild(label, process.execPath, [entry, ...args], env, cwd);
}

// 让 HTTP 请求由实例 A 处理，WebSocket 升级由实例 B 处理。
async function splitGateway(httpBase, websocketBase) {
  const sockets = new Set();
  let nextRunResponse;
  function track(socket) {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  }

  const server = createServer((incoming, outgoing) => {
    const dropped = incoming.method === 'POST' && incoming.url === '/v1/runs' && nextRunResponse;
    if (dropped) nextRunResponse = undefined;
    const remote = request(httpBase + incoming.url, {
      method: incoming.method,
      headers: incoming.headers,
    });
    remote.on('response', (response) => {
      if (dropped) {
        dropped.status = response.statusCode;
        response.resume();
        outgoing.destroy();
        return;
      }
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
    dropNextRunCreationResponse() {
      if (nextRunResponse) throw new Error('已安排中断下一次创建运行响应');
      nextRunResponse = { status: undefined };
      return nextRunResponse;
    },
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
  const childFailure = Promise.withResolvers();
  const reservations = new Map();
  cleanups.push(() => Promise.all([...reservations.values()].map(closeServer)));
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
  const enterpriseToken = key();
  const webhookSecret = key();
  const taskDbPath = join(dataDir, 'tasks.json');
  const agentDbPath = join(dataDir, 'agent.sqlite');
  let closing;

  function manage(child) {
    children.add(child);
    cleanups.push(child.stop);
    void child.finished?.then(([code, reason]) => {
      if (!closing && children.has(child)) {
        childFailure.resolve(child.error(`已退出（${reason ?? code}）`));
      }
    });
    return child;
  }

  async function claimPort(name) {
    const server = reservations.get(name);
    const port = server.address().port;
    await closeServer(server);
    reservations.delete(name);
    return port;
  }

  async function reservePort(name, port) {
    const server = createSocketServer((socket) => socket.destroy());
    await listen(server, port);
    reservations.set(name, server);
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
    const taskBinary = join(
      dataDir,
      process.platform === 'win32' ? 'task-runner.exe' : 'task-runner',
    );
    await buildService(
      'Go Task Runner',
      'go',
      ['build', '-o', taskBinary, '.'],
      { GOTOOLCHAIN: 'local' },
      join(stage, 'task-runner'),
      signal,
    );
    const enterpriseBuildDir = join(dataDir, 'enterprise');
    await buildService(
      'Java Enterprise',
      'mvn',
      ['-B', '-q', '-DskipTests', `-Denterprise.build.directory=${enterpriseBuildDir}`, 'package'],
      {},
      enterpriseDir,
      signal,
      180_000,
    );

    let redisUrl = distributed ? process.env.REDIS_URL?.trim() || '' : '';
    const ports = ['agent', 'gateway', 'knowledge', 'task', 'bff', 'policy', 'edge', 'enterprise'];
    if (distributed) ports.push('secondGateway');
    if (distributed && !redisUrl) ports.push('redis');
    const originUrl = origin && new URL(origin);
    if (originUrl?.hostname === host && originUrl.port) {
      try {
        await reservePort('origin', Number(originUrl.port));
      } catch (error) {
        if (error.code !== 'EADDRINUSE') throw error;
      }
    }
    for (const name of ports) {
      signal.throwIfAborted();
      await reservePort(name);
    }
    const edgeUrl = address(reservations.get('edge').address().port);
    const enterpriseUrl = address(reservations.get('enterprise').address().port);
    const llm = await startMockLlm();
    cleanups.push(() => llm.close());
    const agentPort = await claimPort('agent');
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
    const redisPrefix = `mll-stage12:${key()}:`;
    if (distributed && !redisUrl) {
      const port = await claimPort('redis');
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
    const gatewayPort = await claimPort('gateway');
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
    let gatewayRelay;
    if (distributed) {
      const secondGatewayPort = await claimPort('secondGateway');
      await startGateway(secondGatewayPort);
      gatewayRelay = manage(await splitGateway(gatewayUrl, address(secondGatewayPort)));
      realtimeUrl = gatewayRelay.address;
    }
    const knowledgePort = await claimPort('knowledge');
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
    const taskPort = await claimPort('task');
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
    const bffPort = await claimPort('bff');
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
          ENTERPRISE_URL: enterpriseUrl,
          ENTERPRISE_INTERNAL_TOKEN: enterpriseToken,
          ALLOWED_ORIGINS: origin,
        }),
      );
      await readyHttp(child, bffUrl, signal);
      return child;
    }
    let bff = await startBff();
    const sidecarPort = await claimPort('policy');
    const sidecarUrl = address(sidecarPort);
    const sidecar = manage(
      startChild('Policy Sidecar', sidecarBinary, [], {
        POLICY_HOST: host,
        POLICY_PORT: String(sidecarPort),
        ALLOWED_ORIGINS: origin,
        POLICY_RATE_LIMIT: '1000',
        POLICY_WEBHOOK_SECRET: webhookSecret,
      }),
    );
    await readyHttp(sidecar, sidecarUrl, signal);
    const oidc = await startMockServices(sidecarUrl);
    cleanups.push(() => oidc.close());
    const edgePort = await claimPort('edge');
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

    const enterprisePort = await claimPort('enterprise');
    const javaExecutable = process.platform === 'win32' ? 'java.exe' : 'java';
    const java = process.env.JAVA_HOME
      ? join(process.env.JAVA_HOME, 'bin', javaExecutable)
      : javaExecutable;
    async function startEnterprise() {
      const child = manage(
        startChild('Java Enterprise', java, ['-jar', join(enterpriseBuildDir, 'enterprise.jar')], {
          ...configured,
          PORT: String(enterprisePort),
          DB_PATH: join(dataDir, 'enterprise.sqlite'),
          ENTERPRISE_INTERNAL_TOKEN: enterpriseToken,
          ENTERPRISE_WEBHOOK_URL: `${edgeUrl}/v1/webhooks/enterprise`,
          ENTERPRISE_WEBHOOK_SECRET: webhookSecret,
        }),
      );
      try {
        await readyHttp(
          child,
          enterpriseUrl,
          signal,
          '/healthz',
          (body) => JSON.parse(body).ok === true,
        );
        return child;
      } catch (error) {
        children.delete(child);
        await child.stop();
        throw error;
      }
    }
    let enterprise = await startEnterprise();
    let enterpriseRestart;
    if (reservations.has('origin')) await claimPort('origin');

    return {
      address: edgeUrl,
      agentDbPath,
      mockLlmBaseUrl: llm.baseUrl,
      dropNextRunCreationResponse: gatewayRelay?.dropNextRunCreationResponse,
      demoKey,
      readKey,
      token: oidc.token,
      taskRunner: { address: taskUrl, token: taskToken, dbPath: taskDbPath },
      enterprise: { address: enterpriseUrl, token: enterpriseToken, webhookSecret },
      close,
      async restartAgent() {
        children.delete(agent);
        await agent.stop();
        agent = await startAgent();
      },
      async restartBff() {
        children.delete(bff);
        await bff.stop();
        bff = await startBff();
      },
      async restartEnterprise() {
        if (closing) throw new Error('工作台正在关闭');
        signal.throwIfAborted();
        enterpriseRestart ??= (async () => {
          children.delete(enterprise);
          await enterprise.stop();
          if (closing) throw new Error('工作台正在关闭');
          signal.throwIfAborted();
          enterprise = await startEnterprise();
        })().finally(() => {
          enterpriseRestart = undefined;
        });
        await enterpriseRestart;
      },
      async waitForExit() {
        throw await childFailure.promise;
      },
    };
  } catch (error) {
    await close().catch((cleanupError) => console.error(cleanupError));
    throw error;
  }
}

function webEntry() {
  const web = join(stage, 'web');
  const require = createRequire(join(web, 'package.json'));
  const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  return { web, vite };
}

export async function buildDesktop(signal) {
  const { web, vite } = webEntry();
  await buildService('离线核对页面', process.execPath, [vite, 'build'], {}, web, signal);
  const target = resolve(process.env.CARGO_TARGET_DIR || join(stage, 'target', 'desktop'));
  const desktop = join(stage, 'desktop');
  await buildService(
    'Tauri 桌面端',
    'cargo',
    ['build', '--locked', '--features', 'native', '--bin', 'stage12-desktop'],
    { CARGO_TARGET_DIR: target },
    desktop,
    signal,
    1_200_000,
  );
  const binary = join(
    target,
    'debug',
    process.platform === 'win32' ? 'stage12-desktop.exe' : 'stage12-desktop',
  );
  return (stack) =>
    startChild(
      '桌面核对窗口',
      binary,
      [],
      {
        STAGE12_EDGE_URL: stack.address,
        STAGE12_DESKTOP_TOKEN: stack.demoKey,
      },
      desktop,
    );
}

export async function startWeb(edgeUrl, port, signal) {
  const { web, vite } = webEntry();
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
