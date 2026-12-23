// 第 1 步：换票据、握手检查（路径、来源、票据）、消息格式和应用层心跳
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, test } from 'vitest';
import {
  Client,
  fail,
  getTicket,
  handshake,
  http,
  notYet,
  rawConnection,
  short,
  type ServerMessage,
} from '../src/harness/client.ts';
import { KEY_A, startGateway, type Gateway } from '../src/harness/gateway.ts';
import { closedUrl } from '../src/harness/upstream.ts';

let gateway: Gateway;
beforeAll(async () => {
  gateway = await startGateway({ upstreamUrl: await closedUrl(), autoStop: false });
});
afterAll(() => gateway?.stop());

function codeOf(body: unknown): string | undefined {
  return (body as { error?: { code?: string } } | null)?.error?.code;
}

function messageOf(body: unknown): string {
  return (body as { error?: { message?: string } } | null)?.error?.message ?? short(body);
}

/** 握手应当被拒绝，状态码和错误码都要对 */
async function expectRejected(
  query: string,
  status: number,
  code: string,
  why: string,
  origin?: string,
) {
  const result = await handshake(gateway, query, origin === undefined ? {} : { origin });
  if (result.ok) {
    result.ws.terminate();
    fail(why, `握手被拒绝，返回 ${status} ${code}`, '握手成功了（101）');
  }
  if (result.status !== status || codeOf(result.body) !== code) {
    fail(
      notYet(messageOf(result.body)) ?? why,
      `${status} ${code}`,
      `${result.status}：${short(result.body)}`,
    );
  }
}

function expectFields(
  message: ServerMessage,
  expected: Record<string, unknown>,
  explain: string,
): void {
  for (const [name, value] of Object.entries(expected)) {
    if (JSON.stringify(message[name]) !== JSON.stringify(value)) {
      fail(explain, JSON.stringify(expected), short(message));
    }
  }
}

describe('第 1 步 连接与鉴权', () => {
  test('没带密钥或密钥不对时，换票据和发起任务都返回 401 unauthorized，带 WWW-Authenticate: Bearer；发起任务不等请求体传完就拒绝', async () => {
    for (const [label, headers] of [
      ['没带密钥', {}],
      ['密钥不对', { authorization: 'Bearer wrong-key' }],
      ['方案名不对', { authorization: `Basic ${KEY_A}` }],
    ] as const) {
      const result = await http(gateway, 'POST', '/v1/tickets', { headers });
      if (result.status !== 401 || codeOf(result.body) !== 'unauthorized') {
        fail(
          notYet(messageOf(result.body)) ?? `${label}时不能换到票据`,
          '401 unauthorized',
          `${result.status}：${short(result.body)}`,
        );
      }
      if (result.headers.get('www-authenticate') !== 'Bearer') {
        fail(
          `${label}时 401 响应要带 WWW-Authenticate 头`,
          'WWW-Authenticate: Bearer',
          String(result.headers.get('www-authenticate')),
        );
      }
    }
    // 声明了 1 MiB 的请求体、只发一个字节：先鉴权的网关马上回 401，先读请求体的会一直等下去
    const raw = await rawConnection(gateway);
    raw.send(
      'POST /v1/runs HTTP/1.1\r\nHost: gateway\r\nContent-Type: application/json\r\n' +
        `Content-Length: ${1024 * 1024}\r\n\r\n{`,
    );
    const reply = await raw.response();
    if (
      typeof reply === 'string' ||
      reply.status !== 401 ||
      codeOf(reply.body) !== 'unauthorized'
    ) {
      fail(
        '没带密钥的 POST /v1/runs 要先拒绝，再读请求体：不然谁都能让网关先收下 1 MiB',
        '请求体还没传完就收到 401 unauthorized',
        typeof reply === 'string' ? reply : `${reply.status}：${short(reply.body)}`,
      );
    }
    if (reply.headers['www-authenticate'] !== 'Bearer') {
      fail(
        '发起任务的 401 响应也要带 WWW-Authenticate 头',
        'WWW-Authenticate: Bearer',
        String(reply.headers['www-authenticate']),
      );
    }
  });

  test('用正确的密钥换到票据：201，票据是 tkt_ 加 43 个字符，带过期时间，每次都不同', async () => {
    const before = Date.now();
    const first = await http(gateway, 'POST', '/v1/tickets', {
      headers: { authorization: `bearer ${KEY_A}` },
    });
    if (first.status !== 201) {
      fail(
        notYet(messageOf(first.body)) ?? '方案名不区分大小写，bearer 也要能换到票据',
        '201',
        `${first.status}：${short(first.body)}`,
      );
    }
    const ticket = await getTicket(gateway);
    const body = first.body as { ticket: string; expires_at: string };
    if (body.ticket === ticket)
      fail('两次换到的票据一样', '每次都不同的随机票据', ticket.slice(0, 8) + '…');
    const expiresAt = Date.parse(body.expires_at);
    // 判题用默认的有效期 30 秒；允许两边各差 10 秒
    if (!(expiresAt > before + 20_000 && expiresAt < Date.now() + 40_000)) {
      fail(
        'expires_at 应当是现在加上 TICKET_TTL_MS（默认 30 秒）',
        '大约 30 秒之后',
        body.expires_at,
      );
    }
  });

  test('带有效票据能建立连接，发 ping 收到 pong', async () => {
    const client = await Client.connect(gateway);
    await client.roundTrip();
  });

  test('没带票据、票据不对、已经用过、已经过期的握手，都返回 401 invalid_ticket', async () => {
    await expectRejected('', 401, 'invalid_ticket', '没带票据的握手不能成功');
    await expectRejected(
      '?ticket=tkt_not-a-real-ticket',
      401,
      'invalid_ticket',
      '不存在的票据不能用来握手',
    );
    const ticket = await getTicket(gateway);
    const first = await handshake(gateway, `?ticket=${ticket}`);
    if (!first.ok)
      fail(
        notYet(messageOf(first.body)) ?? '第一次用票据握手就失败了',
        '握手成功',
        `${first.status}：${short(first.body)}`,
      );
    first.ws.terminate();
    await expectRejected(
      `?ticket=${ticket}`,
      401,
      'invalid_ticket',
      '票据只能用一次：第二次握手应当被拒绝',
    );

    const shortLived = await startGateway({
      upstreamUrl: await closedUrl(),
      env: { TICKET_TTL_MS: '100' },
    });
    const expiring = await getTicket(shortLived);
    // 等有效期的 6 倍
    await sleep(600);
    const late = await handshake(shortLived, `?ticket=${expiring}`);
    if (late.ok) {
      late.ws.terminate();
      fail('TICKET_TTL_MS=100 时，600 毫秒后票据应当已经过期', '401 invalid_ticket', '握手成功了');
    }
    if (late.status !== 401 || codeOf(late.body) !== 'invalid_ticket') {
      fail('过期的票据不能用来握手', '401 invalid_ticket', `${late.status}：${short(late.body)}`);
    }
  });

  test('来源不在白名单里的握手返回 403 forbidden_origin，而且不消耗票据', async () => {
    const ticket = await getTicket(gateway);
    // 判题给的白名单是 http://app.example；前缀相同、多一个子域名、换协议都不算
    for (const origin of [
      'http://evil.example',
      'http://app.example.evil.example',
      'https://app.example',
    ]) {
      await expectRejected(
        `?ticket=${ticket}`,
        403,
        'forbidden_origin',
        `来源 ${origin} 不在白名单里，握手应当被拒绝`,
        origin,
      );
    }
    const later = await handshake(gateway, `?ticket=${ticket}`, { origin: 'http://app.example' });
    if (!later.ok) {
      fail(
        '被拒绝的握手不能消耗票据：同一张票据从白名单里的来源应当还能用',
        '握手成功',
        `${later.status}：${short(later.body)}`,
      );
    }
    later.ws.terminate();
  });

  test('握手的路径逐字匹配：不是 /v1/ws 的都返回 404 not_found，不消耗票据；拒绝之后网关自己关掉连接', async () => {
    const ticket = await getTicket(gateway);
    for (const path of ['//', '/v1/ws/', '//v1/ws', '/x/../v1/ws', '/x/%2e%2e/v1/ws', '/v1/%77s']) {
      const raw = await rawConnection(gateway);
      raw.send(
        `GET ${path}?ticket=${ticket} HTTP/1.1\r\nHost: gateway\r\n` +
          'Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n' +
          `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`,
      );
      const reply = await raw.response();
      if (typeof reply === 'string' || reply.status !== 404 || codeOf(reply.body) !== 'not_found') {
        fail(
          (typeof reply === 'string' ? null : notYet(messageOf(reply.body))) ??
            `握手路径是 ${path} 时按「接口不存在」处理`,
          '404 not_found',
          typeof reply === 'string' ? reply : `${reply.status}：${short(reply.body)}`,
        );
      }
      // 测试这一侧不关连接：只等对方关的网关，会被不关连接的客户端一直占着
      if (!(await raw.waitClosed()))
        fail('拒绝握手后网关要自己关掉连接', '连接被网关关掉', '5 秒后连接还开着');
    }
    const later = await handshake(gateway, `?ticket=${ticket}`);
    if (!later.ok)
      fail(
        '路径不对的握手不能消耗票据',
        '同一张票据还能用',
        `${later.status}：${short(later.body)}`,
      );
    later.ws.terminate();
  });

  test('连接数到 MAX_CONNECTIONS 后，握手返回 503 service_unavailable，不消耗票据；有连接断开后同一张票据能连上', async () => {
    // 不取更小的值：TCP 连接的上限是它的 2 倍，换票据、握手用的短连接也算在里面
    const limited = await startGateway({
      upstreamUrl: await closedUrl(),
      env: { MAX_CONNECTIONS: '10' },
    });
    const first = await Client.connect(limited);
    const second = await Client.connect(limited);
    for (let index = 2; index < 10; index += 1) await Client.connect(limited);
    const ticket = await getTicket(limited);
    const rejected = await handshake(limited, `?ticket=${ticket}`);
    if (rejected.ok) {
      rejected.ws.terminate();
      fail('MAX_CONNECTIONS=10 时第 11 条连接不能连上', '503 service_unavailable', '握手成功了');
    }
    if (rejected.status !== 503 || codeOf(rejected.body) !== 'service_unavailable')
      fail(
        '连接数到上限时的状态码',
        '503 service_unavailable',
        `${rejected.status}：${short(rejected.body)}`,
      );
    await second.roundTrip();
    first.ws.terminate();
    // 网关发现连接断开要一点时间，本机几毫秒；上限 5 秒
    const deadline = Date.now() + 5000;
    for (;;) {
      const later = await handshake(limited, `?ticket=${ticket}`);
      if (later.ok) {
        later.ws.terminate();
        break;
      }
      if (later.status !== 503 || Date.now() > deadline)
        fail(
          '有连接断开后，之前被拒绝的票据应当还能用',
          '握手成功',
          `${later.status}：${short(later.body)}`,
        );
      await sleep(20);
    }
  });

  test('白名单里的来源和不带 Origin 的客户端（非浏览器）都能连上', async () => {
    const fromPage = await Client.connect(gateway, { origin: 'http://app.example' });
    await fromPage.roundTrip();
    const fromTool = await Client.connect(gateway);
    await fromTool.roundTrip();
  });

  test('消息格式不对时回 error，连接保持：不是 JSON、不是对象、type 缺失或不认识回 invalid_message；订阅的 topic 不对回 invalid_topic，编号或 last_seq 不对回 invalid_message', async () => {
    const client = await Client.connect(gateway);
    for (const [label, text] of [
      ['不是 JSON', 'hello'],
      ['是数组', '[1,2]'],
      ['缺少 type', '{"id":"a"}'],
      ['type 不认识', '{"type":"publish","id":"a"}'],
    ] as const) {
      const from = client.messages.length;
      client.send(text);
      const reply = await client.until(() => client.messages[from], `发「${text}」后收到回复`);
      if (reply.type !== 'error' || reply['code'] !== 'invalid_message') {
        fail(
          `${label}的消息应当回 error invalid_message`,
          '{"type":"error","code":"invalid_message",…}',
          short(reply),
        );
      }
    }
    const badTopics: unknown[] = ['run:', 'task:run_1', 'run:run 1', `run:${'x'.repeat(129)}`, 42];
    for (const topic of badTopics) {
      const reply = await client.subscribeExpectingError('t1', topic);
      expectFields(
        reply,
        { type: 'error', id: 't1', code: 'invalid_topic' },
        `topic 为 ${JSON.stringify(topic)} 时应当回 invalid_topic`,
      );
    }
    for (const id of ['', 'a b', 'x'.repeat(65)]) {
      const reply = await client.subscribeExpectingError(id, 'run:run_1');
      expectFields(
        reply,
        { type: 'error', code: 'invalid_message' },
        `编号为 ${JSON.stringify(id)} 时应当回 invalid_message`,
      );
    }
    for (const lastSeq of [-1, 1.5, '3']) {
      const reply = await client.subscribeExpectingError('t2', 'run:run_1', lastSeq);
      expectFields(
        reply,
        { type: 'error', id: 't2', code: 'invalid_message' },
        `last_seq 为 ${JSON.stringify(lastSeq)} 时应当回 invalid_message`,
      );
    }
    await client.roundTrip();
  });

  test('超过 64 KiB 的消息以关闭码 1009 断开', async () => {
    const client = await Client.connect(gateway);
    client.send({ type: 'ping', padding: 'x'.repeat(70 * 1024) });
    const closed = await Promise.race([client.closed, sleep(5000).then(() => null)]);
    if (closed === null)
      fail('发了一条 70 KiB 的消息，连接还开着', '以关闭码 1009 断开', '5 秒后连接还开着');
    if (closed.code !== 1009)
      fail('消息太大时用关闭码 1009（Message Too Big）', '1009', String(closed.code));
  });
});
