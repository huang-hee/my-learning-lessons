import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { respond } from './response.mjs';

const startedAt = performance.now();
const release = process.env.RELEASE ?? 'v1';
const pod = hostname();

createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const { status, body } = respond(pathname, {
    release,
    pod,
    elapsedMs: performance.now() - startedAt,
  });
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}).listen(8080, '0.0.0.0');
