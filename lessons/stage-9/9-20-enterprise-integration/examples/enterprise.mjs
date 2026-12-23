// 本地假的企业审批系统。登记我们的决定，办好以后回调。可以让它停机、变慢、重复回调。
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

// region sign
/** HMAC-SHA256(密钥, 时间戳 + "." + 正文)，盖住正文的每一个字节。 */
export function sign(secret, timestamp, body) {
  const hmac = createHmac('sha256', secret);
  hmac.update(`${timestamp}.`).update(body);
  return `sha256=${hmac.digest('hex')}`;
}
// endregion sign

export async function startEnterprise({ port = 0, apiKey, secret, site }) {
  const receipts = new Map();
  const system = {
    /** ok 正常，down 返回 503，error 返回 500，denied 不认密钥，hang 收下请求不回答 */
    mode: 'ok',
    /** 办好以后自动回调几次，0 是不回调 */
    callbacks: 1,
    calls: [],
    /** 现在认哪个密钥，改掉它就是对方换了密钥 */
    apiKey,
    callback,
    stop,
  };

  // region register
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const key = request.headers['idempotency-key'];
    system.calls.push(key);
    if (system.mode === 'hang') return;
    if (system.mode === 'down') return void response.writeHead(503).end();
    if (system.mode === 'error') return void response.writeHead(500).end();
    if (system.mode === 'denied' || request.headers.authorization !== `Bearer ${system.apiKey}`) {
      return void response.writeHead(401).end();
    }
    // 见过的键直接返回上次的回执，不再登记一次
    let receipt = receipts.get(key);
    const known = receipt !== undefined;
    if (!known) {
      const externalId = `INC-${123 + receipts.size}`;
      const { approvalId } = JSON.parse(body);
      receipt = { approvalId, externalId, status: 'ACCEPTED', sequence: 1 };
      receipts.set(key, receipt);
    }
    response.writeHead(known ? 200 : 201, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(receipt));
    if (!known && system.callbacks > 0) void complete(receipt);
  });
  // endregion register

  async function complete(receipt) {
    await sleep(300);
    const event = { ...receipt, eventId: `ent_${randomUUID()}`, status: 'COMPLETED', sequence: 2 };
    for (let i = 0; i < system.callbacks; i++) await callback(event).catch(() => {});
  }

  // region callback
  /** 发一次回调。changes 用来故意弄错：换密钥、挪时间戳、签名以后再改正文。 */
  async function callback(event, changes = {}) {
    const body = JSON.stringify(event);
    const timestamp = Math.floor(Date.now() / 1000) + (changes.shift ?? 0);
    const response = await fetch(`${site()}/webhooks/enterprise`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Timestamp': String(timestamp),
        'X-Webhook-Signature': sign(changes.secret ?? secret, timestamp, body),
      },
      body: changes.body ?? body,
    });
    return { status: response.status, json: await response.json() };
  }
  // endregion callback

  async function stop() {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }

  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  system.url = `http://127.0.0.1:${server.address().port}`;
  return system;
}
