import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const policy = readFileSync(new URL('./policy.json', import.meta.url), 'utf8');

createServer((request, response) => {
  const isPolicy = request.method === 'GET' && request.url === '/policy';
  response.writeHead(isPolicy ? 200 : 404, {
    'content-type': 'application/json; charset=utf-8',
  });
  response.end(isPolicy ? policy : '{"error":"not_found"}');
}).listen(8080, '127.0.0.1');
