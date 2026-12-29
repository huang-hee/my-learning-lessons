import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

/**
 * 给 SDK 配的教学知识库服务，只监听本机。提问和读原文两个接口和 4.20 一致，
 * 另外多一个按游标翻页的文档目录（4.20 没有）。故障按请求安排，方便反复试同一种情况。
 */

export const SERVICE_TOKEN = 'demo-travel-reader';
export const PAGE_SIZE = 3;

/**
 * hang 一直不回应；stall 响应头发了，正文停在一半；cut 正文传到一半断开；drop 收下请求就断开；
 * html 是网关返回的 502 页面；status 返回指定的状态，
 * delayMs 是过多久才回，location 是让调用方跳去的地址；json 用指定的内容回 200
 */
export type Fault =
  | 'hang'
  | 'stall'
  | 'cut'
  | 'drop'
  | 'html'
  | { status: number; retryAfter?: string; delayMs?: number; location?: string }
  | { json: unknown };

export interface ServiceRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
  /** 收到的时刻，毫秒，单调时钟 */
  at: number;
  /** 正常答完，还是没答完调用方就断开了 */
  ended: Promise<'finished' | 'disconnected'>;
}

export interface ServiceOptions {
  /** 第几个请求（从 1 数）出什么故障 */
  fault?: (request: { index: number; method: string; path: string }) => Fault | undefined;
  onRequest?: (request: ServiceRequest) => void;
  port?: number;
}

export interface Service {
  origin: string;
  requests: ServiceRequest[];
  stop(): Promise<void>;
}

const POLICY = '## 住宿标准\n\n住宿每晚最高报销';
const DOCUMENTS = [
  { id: 'expense-policy', title: '差旅与报销', version: 1, markdown: `${POLICY} 500 元。` },
  { id: 'expense-policy', title: '差旅与报销', version: 2, markdown: `${POLICY} 650 元。` },
  { id: 'flight-policy', title: '机票标准', version: 3, markdown: '国内航班订经济舱。' },
  { id: 'train-policy', title: '火车标准', version: 1, markdown: '高铁订二等座。' },
  { id: 'taxi-policy', title: '市内交通', version: 2, markdown: '打车凭票报销。' },
  { id: 'meal-policy', title: '餐补标准', version: 4, markdown: '每天餐补 100 元。' },
  { id: 'visa-guide', title: '签证指引', version: 1, markdown: '签证费用可报销。' },
  { id: 'invoice-guide', title: '发票要求', version: 2, markdown: '发票抬头写公司全称。' },
];

function latest() {
  const byId = new Map(DOCUMENTS.map((document) => [document.id, document]));
  return [...byId.values()];
}

function answer(question: string): unknown {
  if (question.includes('团建')) {
    // 服务端后来新增的拒答原因，还多了一个字段
    return {
      status: 'refused',
      answer: null,
      reason: 'out_of_scope',
      citations: [],
      contact: '行政部',
    };
  }
  const document = DOCUMENTS[1];
  if (!document || !/过夜|住宿/.test(question)) {
    return { status: 'refused', answer: null, reason: 'no_evidence', citations: [] };
  }
  const { id, title, version, markdown } = document;
  const quote = '住宿每晚最高报销 650 元。';
  // 位置按 Unicode 码点数，和 4.20 一样
  const start = Array.from(markdown.slice(0, markdown.indexOf(quote))).length;
  const end = start + Array.from(quote).length;
  return {
    status: 'answered',
    answer: '住宿每晚最高报销 650 元。',
    reason: null,
    citations: [{ doc_id: id, title, version, section: '住宿标准', start, end, quote }],
  };
}

function listing(cursor: string | null): unknown {
  const all = latest();
  const start = cursor === null ? 0 : all.findIndex(({ id }) => id === cursor) + 1;
  const items = all.slice(start, start + PAGE_SIZE);
  const more = start + PAGE_SIZE < all.length;
  return {
    items: items.map(({ id, title, version }) => ({ doc_id: id, title, version })),
    next_cursor: more ? items.at(-1)?.id : null,
  };
}

export async function startService(options: ServiceOptions = {}): Promise<Service> {
  const requests: ServiceRequest[] = [];

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request) body += String(chunk);

    const { method = 'GET', url: path = '/', headers } = request;
    const ended = Promise.withResolvers<'finished' | 'disconnected'>();
    response.on('close', () =>
      ended.resolve(response.writableFinished ? 'finished' : 'disconnected'),
    );
    const record = { method, path, headers, body, at: performance.now(), ended: ended.promise };
    requests.push(record);
    options.onRequest?.(record);

    const reply = (status: number, data: unknown, extra: Record<string, string> = {}) => {
      const requestId = headers['x-request-id'];
      response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        ...(typeof requestId === 'string' ? { 'X-Request-Id': `srv-${requestId}` } : {}),
        ...extra,
      });
      response.end(JSON.stringify(data));
    };

    const fault = options.fault?.({ index: requests.length, method, path });
    if (fault === 'hang') return;
    if (fault === 'drop') {
      request.socket.destroy();
      return;
    }
    if (fault === 'stall' || fault === 'cut') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '1000' });
      response.write('{"status":');
      if (fault === 'cut') setTimeout(() => request.socket.destroy(), 30);
      return;
    }
    if (fault === 'html') {
      response.writeHead(502, { 'Content-Type': 'text/html' });
      response.end('<h1>502 Bad Gateway</h1>');
      return;
    }
    if (fault && 'json' in fault) {
      reply(200, fault.json);
      return;
    }
    if (fault) {
      const { status, retryAfter, delayMs, location } = fault;
      if (delayMs !== undefined) await sleep(delayMs);
      reply(
        status,
        { error: status === 429 ? 'rate_limited' : 'unavailable' },
        {
          ...(retryAfter !== undefined && { 'Retry-After': retryAfter }),
          ...(location !== undefined && { Location: location }),
        },
      );
      return;
    }

    if (headers.authorization !== `Bearer ${SERVICE_TOKEN}`) {
      reply(401, { error: 'unauthorized' });
      return;
    }
    const url = new URL(path, 'http://service');
    if (method === 'POST' && url.pathname === '/v1/knowledge-bases/travel/ask') {
      const { question } = JSON.parse(body) as { question: string };
      reply(200, answer(question));
      return;
    }
    if (method === 'GET' && url.pathname === '/v1/knowledge-bases/travel/documents') {
      reply(200, listing(url.searchParams.get('cursor')));
      return;
    }
    const [, docId, version] =
      /^\/v1\/knowledge-bases\/travel\/documents\/([^/]+)\/(\d+)$/.exec(url.pathname) ?? [];
    const found = DOCUMENTS.find((item) => item.id === docId && String(item.version) === version);
    if (method === 'GET' && found) {
      const { id, title, markdown } = found;
      reply(200, { doc_id: id, title, version: found.version, markdown });
      return;
    }
    reply(404, { error: 'not_found' });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  server.listen(options.port ?? 0, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '4120' } } });
  const service = await startService({
    port: Number(values.port),
    onRequest: ({ method, path }) => console.log(`收到：${method} ${path}`),
  });
  console.log(`教学知识库在运行：${service.origin}，令牌 ${SERVICE_TOKEN}，Ctrl+C 结束`);
}
