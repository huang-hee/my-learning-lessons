// 起始代码已经提供的部分：就绪检查、路径匹配、配置检查、TCP 连接上限，和转发「发起任务」的请求
import { connect, createServer, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { fail, http, rawConnection, short } from '../src/harness/client.ts';
import { KEY_A, spawnGateway, startGateway, type Gateway } from '../src/harness/gateway.ts';
import { closedUrl, startStubUpstream } from '../src/harness/upstream.ts';

function codeOf(body: unknown): string | undefined {
  return (body as { error?: { code?: string } } | null)?.error?.code;
}

function postRun(gateway: Gateway, body: string) {
  return http(gateway, 'POST', '/v1/runs', {
    headers: { authorization: `Bearer ${KEY_A}`, 'content-type': 'application/json' },
    body,
  });
}

/** 上游新建任务的响应：网关只读 run 的 id 和 session_id */
const CREATED = JSON.stringify({ run: { id: 'run_1', session_id: 'ses_1' } });

describe('起始代码已提供', () => {
  test('就绪检查 /healthz 返回 200', async () => {
    const gateway = await startGateway({ upstreamUrl: await closedUrl() });
    const result = await http(gateway, 'GET', '/healthz');
    if (result.status !== 200)
      fail('就绪检查没有返回 200', '200', `${result.status}：${short(result.body)}`);
  });

  test('不存在的路径返回 404 not_found', async () => {
    const gateway = await startGateway({ upstreamUrl: await closedUrl() });
    const result = await http(gateway, 'GET', '/nothing-here');
    const code = (result.body as { error?: { code?: string } }).error?.code;
    if (result.status !== 404 || code !== 'not_found') {
      fail('不存在的路径应当返回 404', '404 not_found', `${result.status}：${short(result.body)}`);
    }
  });

  test('路径逐字匹配：多一个斜杠、编码过、或者根本不是合法地址的请求目标都返回 404，网关照常服务', async () => {
    const gateway = await startGateway({ upstreamUrl: await closedUrl() });
    // fetch 会先把地址规整好再发，这里用原始连接，请求目标原样到达网关
    for (const target of [
      '//',
      'http://[',
      '/healthz/',
      '//healthz',
      '/x/../healthz',
      '/x/%2e%2e/healthz',
      '/%68ealthz',
      '/healthz%2f',
    ]) {
      const raw = await rawConnection(gateway);
      raw.send(`GET ${target} HTTP/1.1\r\nHost: gateway\r\n\r\n`);
      const reply = await raw.response();
      if (typeof reply === 'string' || reply.status !== 404 || codeOf(reply.body) !== 'not_found') {
        fail(
          `请求目标是 ${target} 时按「接口不存在」处理`,
          '404 not_found',
          typeof reply === 'string' ? reply : `${reply.status}：${short(reply.body)}`,
        );
      }
    }
    const later = await http(gateway, 'GET', '/healthz?from=probe');
    if (later.status !== 200)
      fail(
        '收到异常的请求目标后网关要照常服务，查询参数不影响路径匹配',
        '200',
        `${later.status}：${short(later.body)}`,
      );
  });

  test('配置不合法时启动失败：退出码非 0，并说明是哪个变量', async () => {
    for (const [name, value] of [
      ['HEARTBEAT_MS', '0'],
      ['PORT', '70000'],
      ['UPSTREAM_URL', 'ftp://127.0.0.1:4020'],
    ] as const) {
      const gateway = await spawnGateway({
        upstreamUrl: await closedUrl(),
        env: { [name]: value },
      });
      const exit = await Promise.race([gateway.exited, sleep(10_000).then(() => null)]);
      if (exit === null)
        fail(`${name}=${value} 时网关照常启动了`, '启动失败并退出', '10 秒后进程还在运行');
      if (exit.code === 0) fail(`${name}=${value} 时网关退出了，但退出码是 0`, '退出码非 0', '0');
      expect(gateway.logs(), '启动失败的输出里应当写出出错的变量名').toContain(name);
      expect(gateway.logs(), '启动失败要给一句说明，不是一段堆栈').not.toMatch(/^ +at /m);
    }
  });

  test('HOST 设成空字符串时按没设处理：只监听本机，不监听所有网卡', async () => {
    const gateway = await startGateway({ upstreamUrl: await closedUrl(), env: { HOST: '' } });
    // 监听所有网卡时 IPv6 的本机地址也连得上；只监听 127.0.0.1 时连不上
    const reachable = await new Promise<boolean>((resolveReachable) => {
      const socket = connect(Number(new URL(gateway.url).port), '::1');
      socket.once('connect', () => {
        socket.destroy();
        resolveReachable(true);
      });
      socket.once('error', () => resolveReachable(false));
    });
    if (reachable)
      fail(
        'HOST 为空时网关监听了所有网卡，同一网络里的其他机器都能连上',
        '只监听 127.0.0.1',
        '从 ::1 也能连上',
      );
  });

  test('只连不发的 TCP 连接到 MAX_CONNECTIONS 的 2 倍后，新连接直接被关掉；空出来后恢复', async () => {
    const gateway = await startGateway({
      upstreamUrl: await closedUrl(),
      env: { MAX_CONNECTIONS: '4' },
    });
    // 就绪检查留下的长连接也占名额，所以先开满 8 条，至少有一条打开时已经到上限
    const idle = [];
    for (let index = 0; index < 8; index += 1) idle.push(await rawConnection(gateway));
    const extra = await rawConnection(gateway);
    if (!(await extra.waitClosed()))
      fail(
        'TCP 连接数到上限后，新连接要直接关掉：不然只连不发就能占光文件描述符',
        '第 9 条连接被网关关掉',
        '连接一直开着',
      );
    for (const connection of idle) connection.destroy();
    const deadline = Date.now() + 5000;
    for (;;) {
      const raw = await rawConnection(gateway);
      raw.send('GET /healthz HTTP/1.1\r\nHost: gateway\r\nConnection: close\r\n\r\n');
      const reply = await raw.response();
      if (typeof reply !== 'string' && reply.status === 200) break;
      if (Date.now() > deadline)
        fail('占着的连接断开后要恢复服务', '200', typeof reply === 'string' ? reply : '不是 200');
      await sleep(50);
    }
  });

  test('发起任务：请求体超过 1 MiB 返回 413 payload_too_large，不转发给上游', async () => {
    let forwarded = 0;
    const upstreamUrl = await startStubUpstream((_req, res) => {
      forwarded += 1;
      res.writeHead(500).end();
    });
    const gateway = await startGateway({ upstreamUrl });
    const result = await postRun(gateway, JSON.stringify({ input: 'x'.repeat(2 * 1024 * 1024) }));
    if (result.status !== 413 || codeOf(result.body) !== 'payload_too_large')
      fail('请求体太大', '413 payload_too_large', `${result.status}：${short(result.body)}`);
    if (forwarded !== 0) fail('太大的请求体不转发', '上游收到 0 个请求', `${forwarded} 个`);
  });

  test('发起任务：上游的 5xx 原样返回；上游连不上、响应发到一半停住，返回 502 upstream_unavailable', async () => {
    const broken = JSON.stringify({ error: { code: 'internal_error', message: '数据库连不上' } });
    const failing = await startGateway({
      upstreamUrl: await startStubUpstream((_req, res) => {
        res.writeHead(503, { 'Content-Type': 'application/json' }).end(broken);
      }),
    });
    const passed = await postRun(failing, '{"input":"你好"}');
    if (passed.status !== 503 || passed.text !== broken)
      fail('上游的状态码和响应体原样返回', `503：${broken}`, `${passed.status}：${passed.text}`);

    const refused = await startGateway({ upstreamUrl: await closedUrl() });
    // 响应头和前几个字节马上到，剩下的一直不来：超时要管到读完响应体
    const stalled = await startGateway({
      upstreamUrl: await startStubUpstream((_req, res) => {
        res.writeHead(201, { 'Content-Type': 'application/json' }).write('{"run":');
      }),
      env: { UPSTREAM_TIMEOUT_MS: '300' },
    });
    for (const [label, gateway] of [
      ['上游连不上', refused],
      ['上游的响应发到一半停住', stalled],
    ] as const) {
      const result = await postRun(gateway, '{"input":"你好"}');
      if (result.status !== 502 || codeOf(result.body) !== 'upstream_unavailable')
        fail(label, '502 upstream_unavailable', `${result.status}：${short(result.body)}`);
    }
  });

  test('发起任务：上游返回 201 后马上转给客户端，不等会话通知做完；通知做不成也不影响响应', async () => {
    // 会话消息一直不返回。UPSTREAM_TIMEOUT_MS 是 5 秒，等通知做完的网关要 5 秒后才有响应
    const slow = await startGateway({
      upstreamUrl: await startStubUpstream((req, res) => {
        if (req.method === 'POST') res.writeHead(201).end(CREATED);
      }),
    });
    const startedAt = Date.now();
    const created = await postRun(slow, '{"input":"你好"}');
    const elapsed = Date.now() - startedAt;
    if (created.status !== 201 || created.text !== CREATED)
      fail('上游的 201 原样返回', `201：${CREATED}`, `${created.status}：${created.text}`);
    if (elapsed > 3000)
      fail(
        '任务已经建好，客户端不该再等网关读会话消息、发通知',
        '3 秒以内收到 201',
        `${elapsed} 毫秒后才收到`,
      );
    // 上游的响应体不是约定的格式：任务已经建好，不能报成 500
    const odd = await startGateway({
      upstreamUrl: await startStubUpstream((_req, res) => void res.writeHead(201).end('created')),
    });
    const result = await postRun(odd, '{"input":"你好"}');
    if (result.status !== 201 || result.text !== 'created')
      fail('读不懂上游的 201 时原样返回', '201：created', `${result.status}：${result.text}`);
    const alive = await http(odd, 'GET', '/healthz');
    if (alive.status !== 200) fail('之后网关照常服务', '200', String(alive.status));
  });

  test('环境里设了 HTTP_PROXY 等代理变量时，请求照样直达上游：请求带着用户的密钥，不能交给代理', async () => {
    let proxied = 0;
    const proxy = createServer((socket: Socket) => {
      proxied += 1;
      socket.destroy();
    });
    proxy.listen(0, '127.0.0.1');
    await new Promise((resolveListening) => proxy.once('listening', resolveListening));
    const address = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
    try {
      const names = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
      const gateway = await startGateway({
        upstreamUrl: await startStubUpstream((_req, res) => void res.writeHead(400).end('{}')),
        env: Object.fromEntries(
          names.flatMap((name) => [
            [name, address],
            [name.toLowerCase(), address],
          ]),
        ),
      });
      const result = await postRun(gateway, '{"input":"你好"}');
      if (result.status !== 400 || proxied !== 0)
        fail(
          '代理变量不影响网关请求上游',
          '上游的 400，代理没有收到连接',
          `${result.status}：${short(result.body)}，代理收到 ${proxied} 个连接`,
        );
    } finally {
      proxy.close();
    }
  });
});
