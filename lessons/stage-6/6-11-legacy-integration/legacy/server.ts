/**
 * 模拟的老系统：差旅住宿标准维护。照真实系统的脾气写，数据和故障固定，可以重现。
 *
 * 单独运行：node lessons/stage-6/6-11-legacy-integration/legacy/server.ts [--port 6110] [--seed 7]
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { legacyRows } from './data.ts';
import { encodeGb18030 } from './gb18030.ts';

export const PAGE_SIZE = 50;
export const RATE_LIMIT = 2;
const RATE_WINDOW_MS = 1000;
const SESSION_MS = 10 * 60_000;

/** 只在本机教学用的账号，真实系统的账号从环境变量读 */
export const LEGACY_ACCOUNT = { user: 'mcp_ro', password: 'demo-readonly' };

/**
 * hang 一直不回应；stall 正文发到一半停住；error 返回 500；
 * forbid 返回 403；busy 说访问太频繁；expire 当场让会话失效；redirect 返回 307，转到新的登录地址
 */
export type Fault = 'hang' | 'stall' | 'error' | 'forbid' | 'busy' | 'expire' | 'redirect';

export interface LegacyRequest {
  /** 收到请求的时刻，毫秒 */
  at: number;
  kind: 'login' | 'export';
  page?: number;
  /** 取页时带来的会话号 */
  sid?: string;
  outcome: 'ok' | 'denied' | 'login-page' | Fault;
}

export interface LegacyOptions {
  rows?: readonly string[];
  /** 第几个请求（从 1 数）出什么故障 */
  fault?: (request: {
    index: number;
    kind: 'login' | 'export';
    page?: number;
  }) => Fault | undefined;
  /** 每收到一个请求叫一次 */
  onRequest?: (request: LegacyRequest) => void;
  now?: () => number;
  port?: number;
}

export interface LegacyServer {
  origin: string;
  /** 收到过的请求，按先后排 */
  requests: LegacyRequest[];
  /** 源数据，可以在运行中增删 */
  rows: string[];
  stop(): Promise<void>;
}

/** 由种子决定的故障：约 5% 挂住，约 5% 返回 500 */
export function seededFaults(seed: number): NonNullable<LegacyOptions['fault']> {
  return ({ index }) => {
    // 把种子和序号搅在一起，得到 0～1 之间的固定小数
    let mixed = (seed * 0x9e3779b1 + index * 0x85ebca6b) >>> 0;
    mixed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d) >>> 0;
    const share = ((mixed ^ (mixed >>> 12)) >>> 0) / 2 ** 32;
    if (share < 0.05) return 'hang';
    return share < 0.1 ? 'error' : undefined;
  };
}

const LOGIN_PAGE = `<html><head><title>用户登录</title></head>
<body><form action="/zsbz/login.do" method="post">会话已失效，请重新登录</form></body></html>`;

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  let body = '';
  request.setEncoding('latin1');
  for await (const chunk of request) body += String(chunk);
  return new URLSearchParams(body);
}

/** 不管内容是什么编码，响应头一律写 ISO-8859-1 */
function reply(response: ServerResponse, text: string, type = 'text/plain', status = 200): void {
  response.writeHead(status, { 'Content-Type': `${type}; charset=ISO-8859-1` });
  response.end(encodeGb18030(text));
}

export async function startLegacy(options: LegacyOptions = {}): Promise<LegacyServer> {
  const { fault, onRequest, now = () => performance.now(), port = 0 } = options;
  const rows = [...(options.rows ?? legacyRows())];
  const requests: LegacyRequest[] = [];
  const sessions = new Map<string, number>();

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://legacy');
    const kind = url.pathname === '/zsbz/login.do' ? 'login' : 'export';
    if (kind === 'export' && url.pathname !== '/zsbz/export.do') {
      reply(response, 'E404|没有这个功能', 'text/plain', 404);
      return;
    }
    const page = kind === 'export' ? Number(url.searchParams.get('p')) : undefined;
    const sid = url.searchParams.get('sid') ?? undefined;
    const at = now();
    const recent = requests.filter((item) => item.at > at - RATE_WINDOW_MS).length;
    const planned = fault?.({ index: requests.length + 1, kind, page });
    const record: LegacyRequest = { at, kind, page, sid, outcome: planned ?? 'ok' };
    requests.push(record);
    onRequest?.(record);

    if (planned === 'hang') return;
    if (planned === 'error') {
      reply(response, '<h1>500 Internal Server Error</h1>', 'text/html', 500);
      return;
    }
    if (planned === 'forbid') {
      reply(response, '<h1>403 Forbidden</h1>', 'text/html', 403);
      return;
    }
    if (planned === 'redirect') {
      response.writeHead(307, { Location: '/zsbz/login.do?moved=1' }).end();
      return;
    }
    if (planned === 'busy' || recent >= RATE_LIMIT) {
      record.outcome = 'busy';
      reply(response, 'E429|访问过于频繁，请稍后再试');
      return;
    }
    if (kind === 'login') {
      const form = await readForm(request);
      const { user, password } = LEGACY_ACCOUNT;
      if (form.get('yh') !== user || form.get('mm') !== password) {
        record.outcome = 'denied';
        reply(response, 'E401|用户名或密码错误');
        return;
      }
      const created = randomBytes(8).toString('hex');
      sessions.set(created, at + SESSION_MS);
      reply(response, `0000|${created}`);
      return;
    }
    if (planned === 'expire') sessions.clear();
    if ((sessions.get(sid ?? '') ?? 0) <= at) {
      record.outcome = 'login-page';
      reply(response, LOGIN_PAGE, 'text/html');
      return;
    }
    if (!page || !Number.isInteger(page) || page < 1) {
      reply(response, 'E400|页码错误');
      return;
    }
    const lines = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    if (planned === 'stall') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=ISO-8859-1' });
      response.write(`0000|${rows.length}|${page}\r\n`);
      return;
    }
    reply(response, [`0000|${rows.length}|${page}`, ...lines, ''].join('\r\n'));
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    rows,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '6110' },
      seed: { type: 'string' },
      broken: { type: 'string' },
    },
  });
  const brokenPage = Number(values.broken);
  const legacy = await startLegacy({
    port: Number(values.port),
    fault:
      values.seed === undefined
        ? ({ page }) => (page === brokenPage ? 'error' : undefined)
        : seededFaults(Number(values.seed)),
    onRequest: ({ kind, page }) =>
      console.log(kind === 'login' ? '收到：登录' : `收到：第 ${page} 页`),
  });
  const { user, password } = LEGACY_ACCOUNT;
  console.log(`老系统在运行：${legacy.origin}，账号 ${user}，密码 ${password}，Ctrl+C 结束`);
}
