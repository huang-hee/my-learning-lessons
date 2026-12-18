import { once } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { failure } from './contract.ts';
import type { Actor, Check, Desk, Result } from './contract.ts';

function readActor(request: IncomingMessage): Actor | undefined {
  const actor = request.headers['x-demo-actor'];
  if (actor === 'clerk' || actor === 'reviewer' || actor === 'owner' || actor === 'visitor') {
    return actor;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCheck(value: unknown): value is Check {
  if (!isRecord(value)) return false;
  const { subject, nightlyYuan, exception } = value;
  return (
    typeof subject === 'string' &&
    subject.length > 0 &&
    subject.length <= 40 &&
    (nightlyYuan === undefined ||
      (typeof nightlyYuan === 'number' && Number.isSafeInteger(nightlyYuan) && nightlyYuan > 0)) &&
    (exception === undefined || typeof exception === 'boolean')
  );
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > 4096) {
      request.resume();
      throw new RangeError('body_too_large');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

async function route(request: IncomingMessage, desk: Desk): Promise<Result> {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  const { method } = request;
  const actor = readActor(request);
  if (method === 'GET' && path === '/active') return desk.active();
  if (method === 'GET' && path === '/audit') return desk.audit(actor);
  if (method === 'POST' && path === '/rollback') return desk.rollback(actor);

  const review = /^\/reviews\/([a-z\d-]+)\/decision$/u.exec(path)?.[1];
  if (method !== 'POST' || (path !== '/checks' && path !== '/promote' && !review)) {
    return failure(404, 'not_found');
  }

  const body = await readBody(request);
  if (path === '/checks') {
    return isCheck(body) ? desk.check(actor, body) : failure(400, 'invalid_body');
  }
  if (!isRecord(body)) return failure(400, 'invalid_body');
  if (path === '/promote' && typeof body.releaseId === 'string') {
    return desk.promote(actor, body.releaseId);
  }
  if (review && (body.decision === 'approve' || body.decision === 'reject')) {
    return desk.decide(actor, review, body.decision);
  }
  return failure(400, 'invalid_body');
}

function respond(response: ServerResponse, result: Result): void {
  response.writeHead(result.status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'close',
  });
  response.end(JSON.stringify(result.body));
}

export async function startHttp(desk: Desk, port = 0): Promise<{ url: string; server: Server }> {
  const server = createServer((request, response) => {
    void route(request, desk).then(
      (result) => respond(response, result),
      (error: unknown) => {
        if (error instanceof RangeError && error.message === 'body_too_large') {
          respond(response, failure(413, 'body_too_large'));
        } else if (error instanceof SyntaxError || error instanceof TypeError) {
          respond(response, failure(400, 'invalid_body'));
        } else {
          respond(response, failure(500, 'internal_error'));
        }
      },
    );
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    await closeHttp(server);
    throw new Error('无法获取环回监听端口');
  }
  return { server, url: `http://127.0.0.1:${address.port}` };
}

export function closeHttp(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
