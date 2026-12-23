// pnpm lesson demo 2.20：启动假的 Agent 服务、网关（参考答案或 --mine 时自己的代码）和示例页的服务器。
// 示例页服务器做三件事：发页面；代替页面换票据、发起任务（密钥只在这里）；转发 WebSocket，
// 需要时只对某个窗口的连接「限速」，让网关那一侧真的写不出去，模拟慢网络。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startFakeAgent, type FakeRun } from '@mll/lesson-kit/fake-agent';

const { values } = parseArgs({ options: { port: { type: 'string' }, target: { type: 'string' } } });
const pagePort = Number(values.port ?? process.env['PORT'] ?? 5490);
const gatewayPort = pagePort + 1;
const target = resolve(values.target ?? process.env['LESSON_TARGET'] ?? '.');
const pageDir = fileURLToPath(new URL('../examples/demo-page/', import.meta.url));
const API_KEY = 'demo-key';

// region 上游
// 假的 Agent 服务：经网关发起的任务由这里一段段放出文字，每段 4 KB，每 25 毫秒一段，共 30 秒
const agent = await startFakeAgent({ apiKey: API_KEY });
const welcome = agent.createRun('欢迎');
welcome.start();
welcome.delta('这是示例会话。');
welcome.endMessage();
welcome.complete();

async function play(run: FakeRun): Promise<void> {
  run.start();
  for (let index = 1; index <= 1200; index += 1) {
    run.delta(`第 ${index} 段`.padEnd(4096, '。'));
    await sleep(25);
  }
  run.endMessage();
  run.complete();
}
void (async () => {
  for (;;) void play(await agent.nextRun(24 * 3600_000));
})();
// endregion 上游

// region 网关
const gateway = spawn(process.execPath, ['src/main.ts'], {
  cwd: target,
  stdio: 'inherit',
  env: {
    PATH: process.env['PATH'],
    HOST: '127.0.0.1',
    PORT: String(gatewayPort),
    API_KEYS: API_KEY,
    UPSTREAM_URL: agent.url,
    ALLOWED_ORIGINS: `http://localhost:${pagePort},http://127.0.0.1:${pagePort}`,
    // 调小积压上限和缓存，慢窗口几秒内就会落到缓存以外；断开的时限调长，留时间看现象
    MAX_BUFFERED_BYTES: String(64 * 1024),
    RUN_BUFFER_SIZE: '200',
    SLOW_CLIENT_TIMEOUT_MS: '600000',
    LOG_LEVEL: 'warn',
  },
});
gateway.on('exit', (code) => {
  console.error(`网关退出了（退出码 ${code ?? '无'}），示例结束`);
  process.exit(1);
});
for (let ready = false; !ready; await sleep(100)) {
  ready = await fetch(`http://127.0.0.1:${gatewayPort}/healthz`).then(
    (response) => response.ok,
    () => false,
  );
}
// endregion 网关

// region 页面服务器
/** 每个窗口的 WebSocket 转发，限速时不再从网关那一侧读 */
const throttles = new Map<string, { on: boolean }>();

function forward(path: string, body: string | undefined, contentType?: string) {
  return fetch(`http://127.0.0.1:${gatewayPort}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${API_KEY}`,
      ...(contentType === undefined ? {} : { 'content-type': contentType }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function readText(req: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of req as AsyncIterable<Buffer>) text += chunk.toString('utf8');
  return text;
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://demo');
    if (url.pathname === '/' || url.pathname === '/app.js') {
      const file = url.pathname === '/' ? 'index.html' : 'app.js';
      const type = file === 'app.js' ? 'text/javascript' : 'text/html';
      res.writeHead(200, { 'content-type': `${type}; charset=utf-8` });
      res.end(readFileSync(join(pageDir, file)));
    } else if (url.pathname === '/demo/session') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ session_id: welcome.sessionId }));
    } else if (url.pathname === '/demo/ticket' || url.pathname === '/demo/runs') {
      const body = url.pathname === '/demo/runs' ? await readText(req) : undefined;
      const path = url.pathname === '/demo/ticket' ? '/v1/tickets' : '/v1/runs';
      const upstream = await forward(
        path,
        body,
        body === undefined ? undefined : 'application/json',
      );
      res.writeHead(upstream.status, { 'content-type': 'application/json' });
      res.end(await upstream.text());
    } else if (url.pathname === '/demo/throttle') {
      const window = url.searchParams.get('window') ?? '';
      // 改同一个对象：转发连接手里拿着的就是它
      const throttle = throttles.get(window) ?? { on: false };
      throttle.on = url.searchParams.get('on') === '1';
      throttles.set(window, throttle);
      res.writeHead(204).end();
    } else {
      res.writeHead(404).end();
    }
  })().catch((error: unknown) => {
    res.writeHead(502).end(String(error));
  });
});

// WebSocket 握手原样转给网关（带着浏览器的 Origin，网关照常检查），之后在两边之间搬字节
server.on('upgrade', (req, browser: Socket, head: Buffer) => {
  const window = new URL(req.url ?? '/', 'http://demo').searchParams.get('window') ?? '';
  const throttle = throttles.get(window) ?? { on: false };
  throttles.set(window, throttle);
  const upstream = request({
    host: '127.0.0.1',
    port: gatewayPort,
    path: req.url,
    headers: req.headers,
  });
  upstream.on('upgrade', (res, socket: Socket, upstreamHead: Buffer) => {
    const lines = [`HTTP/1.1 101 Switching Protocols`];
    for (const [name, value] of Object.entries(res.headers))
      lines.push(`${name}: ${String(value)}`);
    browser.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (upstreamHead.length > 0) browser.write(upstreamHead);
    if (head.length > 0) socket.write(head);
    browser.pipe(socket);
    // 网关 → 浏览器：不限速时有多少搬多少；限速时每 200 毫秒只读 2 KB，其余留在套接字里，网关那边就写不出去
    const pump = () => {
      if (throttle.on) return;
      for (let chunk: Buffer | null; (chunk = socket.read() as Buffer | null) !== null;)
        browser.write(chunk);
    };
    socket.on('readable', pump);
    const timer = setInterval(() => {
      if (!throttle.on) return pump();
      const chunk = socket.read(Math.min(2048, socket.readableLength)) as Buffer | null;
      if (chunk !== null) browser.write(chunk);
    }, 200);
    const close = () => {
      clearInterval(timer);
      browser.destroy();
      socket.destroy();
    };
    socket.on('close', close).on('error', close);
    browser.on('close', close).on('error', close);
  });
  upstream.on('response', (res) => {
    // 网关拒绝了握手：把它的响应原样转回去
    browser.write(`HTTP/1.1 ${res.statusCode} ${res.statusMessage}\r\nConnection: close\r\n\r\n`);
    browser.destroy();
  });
  upstream.on('error', () => browser.destroy());
  upstream.end();
});

server.listen(pagePort, '127.0.0.1', () => {
  console.log(`示例页：http://127.0.0.1:${pagePort}/ （网关在 ${gatewayPort} 端口）`);
});
// endregion 页面服务器

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    gateway.removeAllListeners('exit');
    gateway.kill('SIGTERM');
    void agent.close().finally(() => process.exit(0));
  });
}
