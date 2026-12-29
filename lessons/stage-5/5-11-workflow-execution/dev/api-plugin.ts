// 把开发服务器收到的 /api 请求交给 src/server/main.ts 里的 handle。改了服务端的代码会重新加载，运行记录清空。
import { Readable } from 'node:stream';
import type { ReadableStream as NodeStream } from 'node:stream/web';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

type Handle = (request: Request) => Promise<Response>;

/** Node 的请求和响应 → 浏览器里那种 Request 和 Response */
export async function forward(
  handle: Handle,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
): Promise<void> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers))
    if (typeof value === 'string') headers.set(name, value);
  const method = incoming.method ?? 'GET';
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  const body = method === 'GET' || method === 'HEAD' ? null : Buffer.concat(chunks);
  const response = await handle(
    new Request(new URL(incoming.url ?? '/', 'http://localhost'), { method, headers, body }),
  );
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) {
    outgoing.end();
    return;
  }
  outgoing.flushHeaders();
  const stream = Readable.fromWeb(response.body as NodeStream);
  // 页面断开时停掉这条连接，服务端就不再给它发
  outgoing.on('close', () => stream.destroy());
  stream.on('error', () => outgoing.destroy());
  stream.pipe(outgoing);
}

export function apiPlugin(): Plugin {
  return {
    name: 'workflow-runs-api',
    configureServer(server: ViteDevServer) {
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/api/')) return next();
        server
          .ssrLoadModule('/src/server/main.ts')
          .then((module) => forward(module['handle'] as Handle, request, response))
          .catch(next);
      });
    },
  };
}
