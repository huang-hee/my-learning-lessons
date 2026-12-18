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

// #region http-route
export async function startServer(receive: Receiver) {
  const server = createServer((request, response) => {
    void handle(request, response);
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    function send(status: number, outcome: string) {
      response.writeHead(status);
      response.end(JSON.stringify({ outcome }));
    }
    try {
      if (request.url !== '/webhook') return send(404, 'not_found');
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        return send(405, 'method_not_allowed');
      }
      const body = await readBody(request);
      if (body === null) {
        response.setHeader('Connection', 'close');
        return send(413, 'too_large');
      }
      const { status, outcome } = await receive(body, {
        timestamp: request.headers['x-webhook-timestamp'],
        signature: request.headers['x-webhook-signature'],
      });
      send(status, outcome);
    } catch {
      if (!response.destroyed && !response.headersSent) send(400, 'bad_request');
    }
  }
  // #endregion http-route
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未获得回环端口');
  return {
    url: `http://127.0.0.1:${address.port}/webhook`,
    close: () => {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      return closed;
    },
  };
}
