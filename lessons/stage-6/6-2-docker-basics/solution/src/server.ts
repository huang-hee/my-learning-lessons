import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { relay } from './index.ts';

const origin = process.env['POLICY_ORIGIN'] ?? 'http://127.0.0.1:8000';

async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? 'GET';
  const request = new URL(req.url ?? '/', 'http://gateway');
  const response = await relay(method, request, origin);
  const body = await response.text();
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(body);
}

createServer((req, res) => {
  void respond(req, res).catch((error: unknown) => {
    console.error(error);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: 'GATEWAY_ERROR' }));
  });
}).listen(3000, '0.0.0.0', () => {
  console.log('gateway listening on 0.0.0.0:3000');
});
