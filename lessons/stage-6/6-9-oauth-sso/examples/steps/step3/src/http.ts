import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Handler = (request: Request) => Promise<Response> | Response;

export async function listen(handler: Handler) {
  const host = '127.0.0.1';
  const server = createServer((req, res) => {
    void respond(req, res);
  });

  async function respond(req: IncomingMessage, res: ServerResponse) {
    try {
      const method = req.method ?? 'GET';
      const body = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += (chunk as Buffer).length;
        if (bytes > 8192) {
          res.writeHead(413).end();
          return;
        }
        body.push(chunk as Buffer);
      }
      const request = new Request(new URL(req.url ?? '/', origin), {
        method,
        headers: new Headers(req.headers as Record<string, string>),
        ...(body.length > 0 && { body: Buffer.concat(body) }),
      });
      const response = await handler(request);
      // Response.error() 表示断开连接，用来演示网络故障
      if (response.type === 'error') return void req.socket.destroy();
      res.statusCode = response.status;
      for (const [name, value] of response.headers) {
        if (name !== 'set-cookie') res.setHeader(name, value);
      }
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) res.setHeader('set-cookie', cookies);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(502).end('本地服务处理请求失败');
    }
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const origin = `http://${host}:${(server.address() as AddressInfo).port}`;
  return { origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

export function cookie(request: Request, name: string) {
  return request.headers
    .get('cookie')
    ?.split('; ')
    .find((pair) => pair.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function setCookie(name: string, value: string, path: string, seconds: number) {
  return `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
}

export function json(body: object, status = 200, cookies: string[] = []) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('set-cookie', value);
  return Response.json(body, { status, headers });
}

export function redirect(location: URL | string, ...cookies: string[]) {
  const headers = new Headers({
    location: String(location),
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  for (const value of cookies) headers.append('set-cookie', value);
  return new Response(null, { status: 302, headers });
}
