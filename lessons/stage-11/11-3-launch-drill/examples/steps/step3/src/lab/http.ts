import { Agent, request } from 'node:http';

export interface Reply {
  /** 连不上时是 0 */
  status: number;
  ttftMs: number | null;
  totalMs: number;
  /** 有没有读到结尾的 done 事件 */
  completed: boolean;
  text: string;
  version: string | undefined;
}

// 每个请求用新连接，不经过系统代理：演练只连本机
const agent = new Agent({ keepAlive: false });

/** 发一个请求，把正文读完。连不上、中途断开、过了 timeoutMs 都不抛错，写在结果里 */
export function call(
  url: string,
  options: { method?: string; session?: string; timeoutMs?: number } = {},
): Promise<Reply> {
  const { method = 'GET', session, timeoutMs } = options;
  const started = performance.now();
  return new Promise((resolve) => {
    let status = 0;
    let ttftMs: number | null = null;
    let text = '';
    let version: string | undefined;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const completed = text.includes('event: done');
      resolve({ status, ttftMs, totalMs: performance.now() - started, completed, text, version });
    };
    const headers = session === undefined ? {} : { 'x-session-id': session };
    const signal = timeoutMs === undefined ? undefined : AbortSignal.timeout(Math.ceil(timeoutMs));
    const outgoing = request(url, { method, agent, headers, signal }, (incoming) => {
      status = incoming.statusCode ?? 0;
      const header = incoming.headers['x-version'];
      version = typeof header === 'string' ? header : undefined;
      incoming.setEncoding('utf8');
      incoming.on('data', (part: string) => {
        ttftMs ??= performance.now() - started;
        text += part;
      });
      incoming.on('error', finish);
      incoming.on('close', finish);
    });
    outgoing.on('error', finish);
    outgoing.end();
  });
}
