import { createHash } from 'node:crypto';
import { Agent, createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Sample } from '../types.ts';

const agent = new Agent({ keepAlive: false });

// region pick
/** 把会话编号算成 0～99 的固定位置：同一个会话总在同一个版本，放量时只进不出 */
export function bucketOf(session: string): number {
  return createHash('sha256').update(`release:${session}`).digest().readUInt32BE(0) % 100;
}
// endregion pick

export class Proxy {
  readonly samples: Sample[] = [];
  readonly #ports = new Map<string, number>();
  readonly #server = createServer((req, res) => this.#forward(req, res));
  readonly #stable: string;
  readonly #candidate: string;
  #percent = 0;

  constructor(stable: string, candidate: string) {
    this.#stable = stable;
    this.#candidate = candidate;
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  register(version: string, port: number): void {
    this.#ports.set(version, port);
  }

  /** 只影响后面新来的请求，正在进行的回复不动 */
  setPercent(percent: number): void {
    this.#percent = percent;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }

  // region forward
  #forward(req: IncomingMessage, res: ServerResponse): void {
    const session = String(req.headers['x-session-id'] ?? '');
    const version = bucketOf(session) < this.#percent ? this.#candidate : this.#stable;
    const started = performance.now();
    let ttftMs: number | null = null;
    let tail = '';
    let recorded = false;
    const record = (status: number) => {
      if (recorded) return;
      recorded = true;
      const completed = tail.includes('event: done');
      this.samples.push({ at: Date.now(), version, status, ttftMs, completed });
    };

    const badGateway = () => {
      record(502);
      if (res.headersSent) return void res.destroy();
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end('{"error":"upstream_unavailable"}');
    };

    const port = this.#ports.get(version);
    if (port === undefined) return badGateway();
    const upstream = request(
      {
        host: '127.0.0.1',
        port,
        path: req.url,
        method: req.method,
        headers: req.headers,
        agent,
      },
      (reply) => {
        const status = reply.statusCode ?? 502;
        res.writeHead(status, reply.headers);
        reply.on('data', (part: Buffer) => {
          ttftMs ??= performance.now() - started;
          // 一个事件可能分在两段里，留住结尾的几十个字节再找
          tail = (tail + part.toString('latin1')).slice(-64);
        });
        reply.on('close', () => {
          record(status);
          // 上游没说完就断了，也要断开客户端，不能当成正常结束
          if (!reply.complete) res.destroy();
        });
        reply.on('error', () => res.destroy());
        reply.pipe(res);
      },
    );
    upstream.on('error', badGateway);
    // 客户端自己走了：停掉上游，不算服务的失败
    res.on('close', () => {
      if (res.writableFinished || recorded) return;
      recorded = true;
      upstream.destroy();
    });
    req.pipe(upstream);
  }
  // endregion forward
}
