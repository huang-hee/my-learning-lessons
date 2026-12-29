import { once } from 'node:events';
import { get, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Connection, Deps, LogEntry } from '../solution/src/types.ts';

export interface Running {
  base: string;
  logs: LogEntry[];
  close(): Promise<void>;
}

/** 用假的依赖启动练习里的服务，只监听本机。没传的依赖都立刻成功 */
export async function startService(target: string, given: Partial<Deps> = {}): Promise<Running> {
  const app = (await import(pathToFileURL(join(target, 'src/app.ts')).href)) as {
    createApp: (deps: Deps) => Server;
  };
  const logs: LogEntry[] = [];
  const connection: Connection = {
    query: (question) => Promise.resolve(`答：${question}`),
    close: () => Promise.resolve(),
  };
  const server = app.createApp({
    documents: [],
    connect: () => Promise.resolve(connection),
    audit: () => Promise.resolve(),
    log: (entry) => logs.push({ ...entry }),
    readDocument: () => Promise.resolve(Buffer.from('')),
    rows: async function* () {},
    shutdown: new AbortController().signal,
    ...given,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    logs,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

export interface Reply {
  status: number;
  body: string;
}

/** 一条要求没满足时的说明，三段：发生了什么、期望什么、实际是什么 */
export function fail(what: string, expected: string, actual: string): never {
  throw new Error(`${what}\n期望：${expected}\n实际：${actual}`);
}

/** 正常的回答只要几毫秒，一次等不到就缩短后面的等待，免得每条要求都等满 */
let limitMs = Number(process.env['ANSWER_LIMIT_MS'] ?? 4000);
export const answerLimit = (): number => limitMs;
export function noAnswer(): void {
  limitMs = Math.min(limitMs, 1000);
}

/** 发一个请求读完回答。每次用新连接，互相不排队 */
export async function fetchText(url: string, requestId = ''): Promise<Reply> {
  const waitMs = answerLimit();
  const until = performance.now() + waitMs;
  const response = await open(url, requestId);
  response.setEncoding('utf8');
  let body = '';
  await answered(
    url,
    '响应头到了，正文一直没有结束',
    until - performance.now(),
    () => response.destroy(),
    async () => {
      for await (const chunk of response) body += String(chunk);
    },
  );
  return { status: response.statusCode ?? 0, body };
}

/** 只等到响应头，正文先不读 */
export function open(url: string, requestId = ''): Promise<IncomingMessage> {
  const request = get(url, { agent: false, headers: { 'x-request-id': requestId } });
  // 到时限主动断开以后还会报一次错，那时已经有结论了
  request.on('error', () => {});
  return answered(
    url,
    '响应头一直没有来',
    answerLimit(),
    () => request.destroy(),
    async () => {
      const [response] = (await once(request, 'response')) as [IncomingMessage];
      return response;
    },
  );
}

async function answered<T>(
  url: string,
  missing: string,
  waitMs: number,
  giveUp: () => void,
  work: () => Promise<T>,
): Promise<T> {
  const { pathname, search } = new URL(url);
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    noAnswer();
    late.reject(
      new Error(
        `请求 GET ${pathname}${decodeURIComponent(search).slice(0, 40)} 没有得到回答\n` +
          `期望：响应写完并结束，出错时也要结束\n实际：等了 ${Math.round(waitMs / 100) / 10} 秒，${missing}`,
      ),
    );
    giveUp();
  }, waitMs);
  try {
    return await Promise.race([work(), late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** 等到条件成立；超过时限返回 false，由调用的一方说明期望什么 */
export async function eventually(
  condition: () => boolean,
  waitMs = answerLimit(),
): Promise<boolean> {
  const until = performance.now() + waitMs;
  while (!condition()) {
    if (performance.now() > until) {
      noAnswer();
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return true;
}
