import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { now } from '../src/clock.ts';
import { loadConfig } from '../src/config.ts';
import { sha256 } from '../src/hash.ts';
import { createHttpServer } from '../src/http/server.ts';
import { insertRun } from '../src/store/runs.ts';
import { insertSession } from '../src/store/sessions.ts';

const RUN_ID = 'run_0123456789abcdef';
const SESSION_ID = 'ses_0123456789abcdef';
const OWNER = sha256('test');

let app: App;
let server: Server;
let directory: string;
let port: number;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'agent-events-test-'));
  app = createApp(loadConfig({ DB_PATH: join(directory, 'agent.sqlite'), API_KEYS: 'test' }));
  // 这几条用例不检查断电后数据还在不在，不用等落盘。默认每个事件提交时都等一次，
  // 有的用例要写一千多个事件，在磁盘慢的机器上会超过限时
  app.db.exec('PRAGMA synchronous = OFF');
  const createdAt = now();
  insertSession(app.db, { id: SESSION_ID, owner: OWNER, createdAt });
  insertRun(app.db, {
    id: RUN_ID,
    owner: OWNER,
    sessionId: SESSION_ID,
    input: '你好',
    agentSnapshot: null,
    idempotencyKey: null,
    requestHash: null,
    createdAt,
  });
  app.events.markStarted(RUN_ID);
  server = createHttpServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  app.db.close();
  rmSync(directory, { recursive: true, force: true });
});

function appendDelta(delta: string): void {
  app.events.append(RUN_ID, 'message.delta', { message_id: 'msg_0123456789abcdef', delta });
}

/** 建立一条连上之后不再读取的事件流连接，返回服务端的响应对象。 */
async function openStalled() {
  const requested = once(server, 'request');
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  socket.write(
    `GET /v1/runs/${RUN_ID}/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer test\r\n\r\n`,
  );
  await once(socket, 'readable');
  const [, response] = (await requested) as [unknown, import('node:http').ServerResponse];
  expect(response.statusCode).toBe(200);
  return { socket, response };
}

const idOf = (match: RegExpMatchArray) => Number(match[1]);
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('事件流：读得慢的客户端', () => {
  it('停止读取的连接积压超过上限时被断开，积压不会一直增长', async () => {
    const { socket, response } = await openStalled();
    const delta = 'x'.repeat(64 * 1024);
    let peak = 0;
    for (let index = 0; index < 512 && !response.destroyed; index += 1) {
      appendDelta(delta);
      peak = Math.max(peak, response.writableLength);
      await tick();
    }
    expect(response.destroyed).toBe(true);
    expect(peak).toBeLessThan(9 * 1024 * 1024);
    socket.destroy();
  });

  it('补发时等客户端读走再继续，停止读取时不会把全部事件读进内存', async () => {
    const delta = 'x'.repeat(16 * 1024);
    for (let index = 0; index < 1000; index += 1) appendDelta(delta);
    const { socket, response } = await openStalled();
    for (let index = 0; index < 50; index += 1) await tick();
    expect(response.writableLength).toBeLessThan(1024 * 1024);
    socket.destroy();
  });

  it('补发期间攒满时断开连接，不丢掉放不下的接着发；重连后序号仍然连续', async () => {
    // 历史只有一批，全部读出来之后停在发送途中：这时写入的事件不会再从库里查到，只能攒着
    for (let index = 0; index < 150; index += 1) appendDelta('x'.repeat(64 * 1024));
    const { socket, response } = await openStalled();
    for (let index = 0; index < 50; index += 1) await tick();
    expect(response.writableLength).toBeGreaterThan(0);
    for (let index = 0; index < 1500; index += 1) appendDelta('补发期间');
    expect(response.destroyed).toBe(true);
    app.events.finish(RUN_ID, { status: 'completed', output: '' });

    let text = '';
    socket.setEncoding('utf8').on('data', (part: string) => (text += part));
    await once(socket, 'close');
    // 断开时最后一个事件可能不完整，只数以空行结束的
    const first = [...text.matchAll(/^id: (\d+)\nevent: .*\ndata: .*\n\n/gm)].map(idOf);
    expect(first.length).toBeGreaterThan(0);

    const resumed = await fetch(`http://127.0.0.1:${port}/v1/runs/${RUN_ID}/events`, {
      headers: { Authorization: 'Bearer test', 'Last-Event-ID': String(first.at(-1)) },
    });
    const rest = [...(await resumed.text()).matchAll(/^id: (\d+)$/gm)].map(idOf);
    expect([...first, ...rest]).toEqual(Array.from({ length: 1652 }, (_, index) => index + 1));
  });

  it('补发超过一页时不重不漏，补发期间写入的事件接在后面', async () => {
    for (let index = 0; index < 1500; index += 1) appendDelta('字'.repeat(100));
    const response = await fetch(`http://127.0.0.1:${port}/v1/runs/${RUN_ID}/events`, {
      headers: { Authorization: 'Bearer test' },
    });
    for (let index = 0; index < 100; index += 1) appendDelta('补发期间');
    app.events.finish(RUN_ID, { status: 'completed', output: '' });
    const ids = [...(await response.text()).matchAll(/^id: (\d+)$/gm)].map(idOf);
    expect(ids).toEqual(Array.from({ length: 1602 }, (_, index) => index + 1));
  });
});
