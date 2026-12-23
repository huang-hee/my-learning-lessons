// 本机的假收集端和假的 Agent 接口，只监听 127.0.0.1，什么都不往外发。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import type { Plugin } from 'vite';
import { COLLECT, LIMIT } from '../solution/src/diagnostics/report.ts';
import { createIssueStore, validReport } from './issues.ts';

const STATUS = '/__monitor/status';
const MAX_BYTES = 64 * 1024;

function send(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      request.resume();
      throw new RangeError('请求体太大');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createReceiver() {
  const store = createIssueStore();
  let failing = false;
  let turn = 0;
  /** 假接口收到过的追踪编号，相当于服务端日志 */
  const traces: string[] = [];

  // region collect
  async function collect(request: IncomingMessage, response: ServerResponse) {
    const body = await readBody(request);
    if (failing) return send(response, 503, { error: 'receiver_unavailable' });
    let reports: unknown;
    try {
      reports = JSON.parse(body);
    } catch {
      return send(response, 400, { error: 'invalid_json' });
    }
    if (!Array.isArray(reports) || reports.length === 0 || reports.length > LIMIT.batch) {
      return send(response, 400, { error: 'invalid_batch' });
    }
    // 一条不合格只丢这一条，不连累同一批的其他几条
    const valid = reports.filter(validReport);
    const rejected = reports.length - valid.length;
    send(response, 200, { accepted: store.add(valid), rejected });
  }
  // endregion collect

  /** 第一次正常说完，第二次中途停顿，第三次说到一半断开，轮着来 */
  async function reply(request: IncomingMessage, response: ServerResponse) {
    await readBody(request);
    const kind = turn % 3;
    turn += 1;
    await wait(400);
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    const text = '国内差旅住宿每晚上限 650 元，两晚最多 1,300 元，超出部分由本人承担。';
    for (let start = 0; start < text.length; start += 4) {
      if (response.destroyed) return;
      if (start === 16 && kind === 1) await wait(2600);
      if (start === 24 && kind === 2) return void response.destroy();
      response.write(text.slice(start, start + 4));
      await wait(60);
    }
    response.end('\f');
  }

  async function handle(request: IncomingMessage, response: ServerResponse, path: string) {
    if (path === COLLECT && request.method === 'POST') return collect(request, response);
    if (path === STATUS) {
      if (request.method === 'POST') failing = (await readBody(request)) === 'true';
      return send(response, 200, {
        failing,
        issues: store.issues(),
        lost: store.lost(),
        recent: store.recent,
        traces,
      });
    }
    traces.unshift(String(request.headers['traceparent']).split('-')[1] ?? '');
    traces.length = Math.min(traces.length, 100);
    if (path === '/api/reply') return reply(request, response);
    if (path.startsWith('/api/runs/')) {
      return send(response, 200, { title: '杭州差旅 · 住宿核对', steps: 12 });
    }
    send(response, 404, { error: 'not_found' });
  }

  return (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const path = request.url?.split('?')[0] ?? '';
    if (path !== COLLECT && path !== STATUS && !path.startsWith('/api/')) return next();
    handle(request, response, path).catch((error: unknown) => {
      if (response.headersSent || response.destroyed) return;
      send(response, error instanceof RangeError ? 413 : 500, { error: 'receiver_error' });
    });
  };
}

export function localReceiver(): Plugin {
  return {
    name: 'lesson-local-receiver',
    configureServer(server) {
      server.middlewares.use(createReceiver());
    },
  };
}
