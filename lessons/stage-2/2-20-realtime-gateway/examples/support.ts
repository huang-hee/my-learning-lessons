// 示例共用：启动假的 Agent 服务和一个网关（默认是参考实现），换票据、连 WebSocket、打印收到的消息。
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { startFakeAgent, type FakeAgent } from '@mll/lesson-kit/fake-agent';
import WebSocket from 'ws';

export const API_KEY = 'demo-key';

/** 网关代码的位置：设了 LESSON_TARGET 就用它（如 workspace/2.20），否则用参考实现 */
const target =
  process.env['LESSON_TARGET'] ??
  fileURLToPath(new URL('../../../../projects/realtime-gateway/node/', import.meta.url));

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  return port;
}

export interface Setup {
  agent: FakeAgent;
  url: string;
  wsUrl: string;
  close(): Promise<void>;
}

/** 假的 Agent 服务加一个网关；env 覆盖网关的配置 */
export async function setup(env: Record<string, string> = {}): Promise<Setup> {
  const agent = await startFakeAgent({ apiKey: API_KEY });
  const port = await freePort();
  const gateway = spawn(process.execPath, ['src/main.ts'], {
    cwd: target,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      PATH: process.env['PATH'],
      PORT: String(port),
      API_KEYS: API_KEY,
      UPSTREAM_URL: agent.url,
      ALLOWED_ORIGINS: 'http://app.example',
      LOG_LEVEL: 'error',
      ...env,
    },
  });
  const url = `http://127.0.0.1:${port}`;
  for (let ready = false; !ready; await sleep(50)) {
    ready = await fetch(`${url}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
  }
  return {
    agent,
    url,
    wsUrl: `ws://127.0.0.1:${port}/v1/ws`,
    async close() {
      gateway.kill('SIGTERM');
      await once(gateway, 'exit');
      await agent.close();
    },
  };
}

export async function ticket(setup: Setup): Promise<string> {
  const response = await fetch(`${setup.url}/v1/tickets`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_KEY}` },
  });
  const body = (await response.json()) as { ticket: string };
  return body.ticket;
}

/** 连上网关，把收到的每条消息交给 onMessage */
export async function connect(
  setup: Setup,
  onMessage: (message: Record<string, unknown>) => void,
): Promise<WebSocket> {
  const ws = new WebSocket(`${setup.wsUrl}?ticket=${await ticket(setup)}`);
  ws.on('message', (data) =>
    onMessage(JSON.parse((data as Buffer).toString('utf8')) as Record<string, unknown>),
  );
  await once(ws, 'open');
  return ws;
}

/** 打印一条消息：event 只留序号和类型，其余原样 */
export function show(prefix: string, message: Record<string, unknown>): void {
  const text =
    message['type'] === 'event'
      ? `{ type: event, id: ${String(message['id'])}, seq: ${String(message['seq'])}, event: ${String(message['event'])} }`
      : JSON.stringify(message);
  console.log(`   ${prefix}${text}`);
}

export { sleep };
