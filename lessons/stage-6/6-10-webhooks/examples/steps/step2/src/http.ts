// 现成的文件：把 HTTP 请求变成「原始字节加两个头」，交给对应来源的接收器
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Receiver } from './index.ts';

const maxBytes = 16 * 1024;

// #region read-body
async function readBody(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}
// #endregion read-body

export type ServerOptions = {
  /** 来源的名字 → 它的接收器，地址是 /webhooks/<来源> */
  receivers: Record<string, Receiver>;
  health?: () => object;
  host?: string;
  port?: number;
};

// #region http-route
export async function startServer(options: ServerOptions) {
  const { health = () => ({}), host = '127.0.0.1', port = 0 } = options;
  const routes = new Map(
    Object.entries(options.receivers).map(([source, receive]) => [`/webhooks/${source}`, receive]),
  );
  const server = createServer((request, response) => void handle(request, response));

  async function handle(request: IncomingMessage, response: ServerResponse) {
    function send(status: number, body: object) {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(body));
    }
    try {
      if (request.url === '/healthz') return send(200, health());
      const receive = routes.get(request.url ?? '');
      if (!receive) return send(404, { outcome: 'not_found' });
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return send(405, { outcome: 'method_not_allowed' });
      }
      const body = await readBody(request);
      if (body === null) {
        response.setHeader('Connection', 'close');
        return send(413, { outcome: 'too_large' });
      }
      const { status, outcome } = await receive(body, {
        timestamp: request.headers['x-webhook-timestamp'],
        signature: request.headers['x-webhook-signature'],
      });
      send(status, { outcome });
    } catch (error) {
      console.error('接收请求时出错', error);
      if (!response.destroyed && !response.headersSent) send(500, { outcome: 'error' });
    }
  }
  // #endregion http-route
  server.listen(port, host);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('没有拿到端口');
  return {
    origin: `http://${address.address}:${address.port}`,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeIdleConnections();
      await closed;
    },
  };
}
