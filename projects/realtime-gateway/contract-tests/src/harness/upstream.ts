// 上游：用 @mll/lesson-kit 的假 Agent 服务，由测试逐个放出事件、制造断线和缺口。
import { randomInt } from 'node:crypto';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startFakeAgent, type FakeAgent, type FakeRun } from '@mll/lesson-kit/fake-agent';
import { isPortListening } from '@mll/lesson-kit/ports';
import { onTestFinished } from 'vitest';
import { KEY_A, KEY_B } from './gateway.ts';
import { claimPort } from './port-clash.ts';

export type { FakeAgent, FakeRun };

/** 启动假 Agent 服务（认 KEY_A），当前用例结束时关闭 */
export async function startUpstream(options: { autoClose?: boolean } = {}): Promise<FakeAgent> {
  const agent = await startFakeAgent({ apiKey: KEY_A, autoStart: false });
  const releasePort = claimPort('假 Agent 服务', Number(new URL(agent.url).port));
  if (options.autoClose !== false)
    onTestFinished(async () => {
      await agent.close();
      releasePort();
    });
  return agent;
}

/** 这个任务的事件流被请求了几次 */
export function eventRequests(agent: FakeAgent, runId: string) {
  return agent.requests.filter(
    (item) => item.method === 'GET' && item.path === `/v1/runs/${runId}/events`,
  );
}

/** 放出 count 个文字片段（序号接着已有的往后排），返回最后一个序号 */
export function emitDeltas(run: FakeRun, count: number, text = '字'): number {
  for (let index = 0; index < count; index += 1) run.delta(text);
  return run.events.length;
}

/**
 * 有归属的上游：KEY_A 的请求原样转给假 Agent 服务；KEY_B 访问任务和会话一律 404，
 * 就像 Agent 服务对「属于别的密钥」的资源那样。记录每个请求带的密钥，检查网关用的是哪个。
 */
export async function startOwnedUpstream(agent: FakeAgent) {
  const seen: { key: string; path: string }[] = [];
  const target = new URL(agent.url);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const key = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
    seen.push({ key, path: req.url ?? '' });
    if (key === KEY_B) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'not_found', message: '任务不存在' } }));
      return;
    }
    const forward = request(
      {
        host: target.hostname,
        port: target.port,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (upstream) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.headers);
        upstream.pipe(res);
      },
    );
    forward.on('error', () => res.destroy());
    res.on('close', () => forward.destroy());
    req.pipe(forward);
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolveListening) => server.once('listening', resolveListening));
  const { port } = server.address() as AddressInfo;
  const releasePort = claimPort('假 Agent 服务', port);
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolveClosed) => server.close(() => resolveClosed()));
    releasePort();
  });
  return { url: `http://127.0.0.1:${port}`, seen };
}

/** 用测试自己给的处理函数当上游：制造假 Agent 服务不会做的事，比如响应发到一半停住。当前用例结束时关闭 */
export async function startStubUpstream(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<string> {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await new Promise((resolveListening) => server.once('listening', resolveListening));
  const { port } = server.address() as AddressInfo;
  const releasePort = claimPort('假 Agent 服务', port);
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolveClosed) => server.close(() => resolveClosed()));
    releasePort();
  });
  return `http://127.0.0.1:${port}`;
}

/**
 * 一个没有程序监听的地址：连上游时立即被拒绝。
 * 不能让系统分配一个端口再放掉：别的用例这时启动服务，系统可能又分配到它，「连不上」就成了连上别人的服务。
 * 系统自动分配的端口默认从 32768 起（Linux）或 49152 起（macOS、Windows），所以从更小的里面挑
 */
export async function closedUrl(): Promise<string> {
  for (;;) {
    const port = randomInt(20_000, 30_000);
    if (!(await isPortListening(port))) return `http://127.0.0.1:${port}`;
  }
}

export { KEY_B };
