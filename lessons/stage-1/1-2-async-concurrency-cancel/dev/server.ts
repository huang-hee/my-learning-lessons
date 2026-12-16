// 判题、示例和课文示例共用的本地 HTTP 服务：记下每个请求什么时候开始、结束、被断开。
//
// 路由：
//   /delay/<毫秒>   等这么久再返回 200
//   /hang           一直不返回，直到客户端断开
//   /stall          立即发出响应头，响应体一直不发完，直到客户端断开
//   /status/<状态码> 立即返回这个状态码
//   /hold/<名字>    一直等，直到调用 server.release(名字) 才返回 200
// 设置了 capacity 时，同时处理的请求超过它，多出来的立即返回 429（请求过多）。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ServerEvent {
  kind: 'start' | 'finish' | 'disconnect';
  path: string;
  status?: number;
  /** 从服务启动算起的毫秒数 */
  at: number;
  /** 这件事发生之后，同时在处理的请求数 */
  active: number;
}

export interface LocalServer {
  url(path: string): string;
  readonly events: readonly ServerEvent[];
  /** 同时处理的请求数最多到过几个 */
  readonly maxActive: number;
  active(): number;
  release(name: string): void;
  close(): Promise<void>;
}

export interface ServerOptions {
  capacity?: number;
  onEvent?: (event: ServerEvent) => void;
}

export async function startServer(options: ServerOptions = {}): Promise<LocalServer> {
  const started = performance.now();
  const events: ServerEvent[] = [];
  const held = new Map<string, () => void>();
  let active = 0;
  let maxActive = 0;

  const record = (kind: ServerEvent['kind'], path: string, status?: number) => {
    const event: ServerEvent = { kind, path, at: performance.now() - started, active };
    if (status !== undefined) event.status = status;
    events.push(event);
    options.onEvent?.(event);
  };

  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const path = req.url ?? '/';
    // 路由只看路径部分，查询参数（如 ?n=3）只用来区分同一路由的多个请求
    const [, route = '', arg = ''] = new URL(path, 'http://localhost').pathname.split('/');
    if (options.capacity !== undefined && active >= options.capacity) {
      res.statusCode = 429;
      res.end('too many requests');
      record('finish', path, 429);
      return;
    }
    active += 1;
    maxActive = Math.max(maxActive, active);
    record('start', path);

    let timer: NodeJS.Timeout | undefined;
    let done = false;
    const finish = (status: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (route === 'hold') held.delete(arg);
      active -= 1;
      res.statusCode = status;
      res.end(`${status} ${path}`);
      record('finish', path, status);
    };
    // 响应还没发完连接就关了：客户端中断了请求
    res.on('close', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (route === 'hold') held.delete(arg);
      active -= 1;
      record('disconnect', path);
    });

    if (route === 'delay') timer = setTimeout(() => finish(200), Number(arg));
    else if (route === 'status') finish(Number(arg));
    else if (route === 'hold') held.set(arg, () => finish(200));
    else if (route === 'stall') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.write('响应体的前一半……');
    } else if (route !== 'hang') finish(404);
  };

  const server = createServer(handle);
  server.listen(0, '127.0.0.1'); // 0：由系统分配一个空闲端口
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: (path) => `http://127.0.0.1:${port}${path}`,
    events,
    get maxActive() {
      return maxActive;
    },
    active: () => active,
    release: (name) => held.get(name)?.(),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections(); // 还挂着的请求也一起断开，不等它们
        server.close(() => resolve());
      }),
  };
}
