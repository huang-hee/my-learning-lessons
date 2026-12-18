import { createHmac, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Http from '../solution/src/http.ts';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { createReceiver } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;
const { startServer } = (await import(join(target, 'src', 'http.ts'))) as typeof Http;

const now = 1_800_000_000;
let serial = 0;

function wireEvent(
  id = `校验-${++serial}`,
  version = 3,
  { type = 'policy.published', library = 'travel', policyId = 'expense-policy' } = {},
) {
  return Buffer.from(
    `{ "id": ${JSON.stringify(id)}, "type": ${JSON.stringify(type)}, "library": ${JSON.stringify(library)}, "policyId": ${JSON.stringify(policyId)}, "version": ${version} }\n`,
  );
}

async function setup(beforeApply: Module.ReceiverOptions['apply'] = async () => {}) {
  const secret = randomBytes(32);
  const applied: string[] = [];
  const receive = await observed('初始化接收器', '创建可调用的接收器', () =>
    createReceiver({
      secret,
      now: () => now,
      async apply(event) {
        await beforeApply(event);
        applied.push(event?.id);
      },
    }),
  );
  function auth(body: Buffer, at: number | string = now) {
    const timestamp = String(at);
    const signed = Buffer.concat([Buffer.from(`${timestamp}.`, 'ascii'), body]);
    return { timestamp, signature: createHmac('sha256', secret).update(signed).digest('hex') };
  }
  return { receive, auth, applied };
}

function format(value: unknown) {
  return inspect(value, { breakLength: Infinity, depth: 3, customInspect: false }).replace(
    /\r?\n/g,
    ' ',
  );
}

function check(actual: unknown, expected: unknown, observation: string) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${observation}\n期望：${format(expected)}\n实际：${format(actual)}`);
  }
}

async function observed<T>(
  observation: string,
  expected: string,
  call: () => T | Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const reason = error instanceof Error ? format(error.message || error.name) : format(error);
    throw new Error(`${observation}\n期望：${expected}\n实际：抛出 ${reason}`, { cause: error });
  }
}

test('原始请求体签名正确时接收事件并新增核对任务', async () => {
  const { auth, receive, applied } = await setup();
  const event = wireEvent('发布-有效');
  const scenario = '提交带空白和多字节字符的原始请求体';
  const reply = await observed(scenario, '返回 200 applied', () => receive(event, auth(event)));
  check(reply, { status: 200, outcome: 'applied' }, scenario);
  check(applied, ['发布-有效'], '读取新增的核对任务');
});

test('签名缺失、格式错误或原文被改时拒收事件', async () => {
  const { auth, receive, applied } = await setup();
  const body = wireEvent('签名边界');
  const valid = auth(body);
  const normalize = Buffer.from(JSON.stringify(JSON.parse(body.toString('utf8'))));
  const invalidDeliveries: [string, Buffer, Module.DeliveryHeaders][] = [
    ['去掉原始正文的空白后保留原签名', normalize, valid],
    ['提交原始正文但省略签名头', body, { timestamp: valid.timestamp }],
    ['签名头只有 2 个十六进制字符', body, { ...valid, signature: '01' }],
    ['在签名头末尾多加两个十六进制字符', body, { ...valid, signature: valid.signature + '00' }],
    ['在签名头末尾加换行', body, { ...valid, signature: valid.signature + '\n' }],
    ['重复发送两个签名头', body, { ...valid, signature: [valid.signature, valid.signature] }],
    [
      '替换签名头的第一个字符',
      body,
      { ...valid, signature: valid.signature.replace(/^./, (c) => (c === '0' ? '1' : '0')) },
    ],
    ['只改时间戳并保留原签名', body, { ...valid, timestamp: String(now + 1) }],
    ['按带加号的时间戳计算有效签名', body, auth(body, `+${now}`)],
    ['按带前导零的 13 位时间戳计算有效签名', body, auth(body, `000${now}`)],
  ];
  for (const [scenario, raw, headers] of invalidDeliveries) {
    const reply = await observed(scenario, '返回 401', () => receive(raw, headers));
    check(reply?.status, 401, scenario);
    check(applied, [], `${scenario}后检查是否误写入任务`);
  }
  const scenario = '用大写十六进制签名重送同一事件 ID';
  const reply = await observed(scenario, '返回 200 applied', () =>
    receive(body, { ...valid, signature: valid.signature.toUpperCase() }),
  );
  check(reply?.status, 200, scenario);
  check(reply?.outcome, 'applied', scenario);
  check(applied, ['签名边界'], '合法请求新增一条核对任务');
});

test('只接受与接收时间相差至多 300 秒的签名投递', async () => {
  const { auth, receive, applied } = await setup();
  for (const [offset, status] of [
    [-301, 401],
    [301, 401],
    [-300, 200],
    [300, 200],
  ] as const) {
    const body = wireEvent();
    const scenario = `签名时间戳减去接收时间为 ${offset} 秒`;
    const reply = await observed(scenario, `返回 ${status}`, () =>
      receive(body, auth(body, now + offset)),
    );
    check(reply?.status, status, scenario);
  }
  check(applied.length, 2, '检查窗口内外分别留下的任务数');
  const paddedBody = wireEvent('时间戳含前导零');
  const padded = auth(paddedBody, String(now).padStart(12, '0'));
  const scenario = '按带前导零的合法 12 位时间戳计算签名并投递';
  const reply = await observed(scenario, '返回 200', () => receive(paddedBody, padded));
  check(reply?.status, 200, scenario);
  check(applied.slice(2), ['时间戳含前导零'], '检查合法的 12 位时间戳是否新增任务');
});

test('验签后拒绝 JSON 无效或字段不符合契约的事件', async () => {
  const { auth, receive, applied } = await setup();
  const malformed = Buffer.from('{"id":');
  const invalidUtf8 = Buffer.from(wireEvent('X'));
  invalidUtf8[invalidUtf8.indexOf('X')] = 0xff;
  const unsignedScenario = '签名缺失且正文 JSON 不完整';
  const unsigned = await observed(unsignedScenario, '优先返回 401', () =>
    receive(malformed, { timestamp: String(now) }),
  );
  check(unsigned?.status, 401, unsignedScenario);
  check(applied, [], '签名缺失且正文无效时检查是否误写入任务');
  const invalidBodies: [string, Buffer][] = [
    ['JSON 不完整', malformed],
    ['正文是 JSON null', Buffer.from('null')],
    ['事件 ID 只有空白', wireEvent('   ')],
    ['版本是 0', wireEvent('invalid-version', 0)],
    ['版本是小数', wireEvent('fraction', 1.5)],
    ['版本超过安全整数上限', wireEvent('unsafe-version', Number.MAX_SAFE_INTEGER + 1)],
    ['事件类型不是 policy.published', wireEvent('wrong-type', 3, { type: 'policy.draft' })],
    ['制度库不是 travel', wireEvent('wrong-library', 3, { library: 'finance' })],
    ['制度 ID 不是 expense-policy', wireEvent('wrong-policy', 3, { policyId: 'meal-policy' })],
    ['正文含无效 UTF-8 字节', invalidUtf8],
  ];
  for (const [input, body] of invalidBodies) {
    const scenario = `签名正确，但${input}`;
    const reply = await observed(scenario, '返回 400', () => receive(body, auth(body)));
    check(reply?.status, 400, scenario);
    check(applied, [], `${scenario}。检查是否误写入任务`);
  }
});

test('HTTP 入口保留原始字节并拒绝超过 16 KiB 的请求体', async () => {
  const { auth, receive, applied } = await setup();
  const server = await observed('启动 HTTP 接收器', '监听本机回环端口', () => startServer(receive));
  try {
    const limit = 16 * 1024;
    async function send(id: string, size: number, chunked: boolean, status: number) {
      const original = wireEvent(id);
      const body = Buffer.concat([original, Buffer.alloc(size - original.length, 0x20)]);
      const { timestamp, signature } = auth(body);
      const scenario = `往回环端口${chunked ? '分块' : '带长度头'}发送 ${size} 字节`;
      const actual = await observed(
        scenario,
        `返回 HTTP ${status}`,
        () =>
          new Promise<number | undefined>((resolve, reject) => {
            const req = request(
              server.url,
              {
                method: 'POST',
                headers: {
                  'x-webhook-timestamp': timestamp,
                  'x-webhook-signature': signature,
                  ...(chunked ? { 'transfer-encoding': 'chunked' } : { 'content-length': size }),
                },
                signal: AbortSignal.timeout(5000),
              },
              (response) => {
                response.once('error', reject);
                response.once('end', () => resolve(response.statusCode));
                response.resume();
              },
            );
            req.once('error', reject);
            if (chunked) {
              req.write(body.subarray(0, 1024));
              req.end(body.subarray(1024));
            } else {
              req.end(body);
            }
          }),
      );
      check(actual, status, scenario);
    }
    await send('HTTP 原文', limit, false, 200);
    await send('HTTP 超限', limit + 1, false, 413);
    check(applied, ['HTTP 原文'], '检查带长度头的临界请求和超限请求留下的任务');
    await send('HTTP 分块原文', limit, true, 200);
    await send('HTTP 分块超限', limit + 1, true, 413);
    check(applied, ['HTTP 原文', 'HTTP 分块原文'], '检查分块的临界请求和超限请求留下的任务');
  } finally {
    await observed('结束 HTTP 测试', '关闭本机回环端口', () => server.close());
  }
});

test('同一事件成功后再次投递返回已处理，任务仍只有一条', async () => {
  const { auth, receive, applied } = await setup();
  const body = wireEvent('串行重复');
  const first = auth(body);
  const initial = await observed('首次投递事件', '返回 200', () => receive(body, first));
  check(initial?.status, 200, '首次投递事件');
  for (const [scenario, headers] of [
    ['在时间窗口内原样重送第一包', first],
    ['用新签名重送同一个事件 ID', auth(body, now + 20)],
  ] as const) {
    const reply = await observed(scenario, '返回 200 duplicate', () => receive(body, headers));
    check(reply, { status: 200, outcome: 'duplicate' }, scenario);
  }
  check(applied, ['串行重复'], '检查重送后仍只有一次副作用');
});

test('同一事件并发到达时两次响应都等到同一份处理成功', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { auth, receive, applied } = await setup(async () => {
    entered.resolve();
    await release.promise;
  });
  const body = wireEvent('并发重复');
  const first = observed('发起首份投递并阻塞写入', '放行后返回处理结果', () =>
    receive(body, auth(body)),
  );
  let second: Promise<Module.Reply> | undefined;
  let repliedEarly: boolean;
  try {
    await Promise.race([entered.promise, first]);
    second = observed('首份投递还在写入时，给同一事件发第二份投递', '等待同一次写入', () =>
      receive(body, auth(body, now + 1)),
    );
    repliedEarly = await Promise.race([second.then(() => true), setImmediate(false)]);
  } finally {
    release.resolve();
  }
  const replies = await Promise.all([first, second]);
  check(repliedEarly, false, '处理被挡住时观察第二份投递是否已经响应');
  check(
    replies.map((reply) => reply?.outcome).sort(),
    ['applied', 'duplicate'],
    '放行业务处理后检查两次响应',
  );
  check(applied, ['并发重复'], '检查两个并发请求经过后实际新增的任务');
});

test('写入前失败会返回可重试响应，重送能完成任务', async () => {
  const releaseFailure = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  let calls = 0;
  const { auth, receive, applied } = await setup(async () => {
    if (++calls === 1) {
      entered.resolve();
      await releaseFailure.promise;
      throw new Error('模拟写入前失败');
    }
  });
  const body = wireEvent('失败后补送');
  const first = observed('首次投递，业务将在写入前失败', '返回 503', () =>
    receive(body, auth(body)),
  );
  let duplicate: Promise<Module.Reply> | undefined;
  try {
    await Promise.race([first, entered.promise]);
    duplicate = observed('同 ID 的并发投递遇到这一次写入前失败', '返回 503', () =>
      receive(body, auth(body, now + 1)),
    );
    await Promise.race([duplicate, setImmediate()]);
  } finally {
    releaseFailure.resolve();
  }
  const replies = await Promise.all([first, duplicate]);
  check(
    replies.map((reply) => reply?.status),
    [503, 503],
    '同一批投递共同等到失败结果',
  );
  check(applied, [], '写入前失败后读取任务');
  const retryScenario = '发送方给同一事件重新签名并重送';
  const retry = await observed(retryScenario, '返回 200 applied', () =>
    receive(body, auth(body, now + 2)),
  );
  check(retry, { status: 200, outcome: 'applied' }, retryScenario);
  check(applied, ['失败后补送'], '重试成功后读取任务');
});

test('同一制度的两个不同事件各自新增核对任务', async () => {
  const { auth, receive, applied } = await setup();
  const first = wireEvent('发布一', 1);
  const second = wireEvent('发布二', 2);
  const scenario = '同时投递同一制度两个版本的发布事件，事件 ID 不同';
  const replies = await observed(scenario, '两次投递均返回 applied', () =>
    Promise.all([receive(first, auth(first)), receive(second, auth(second))]),
  );
  check(
    replies.map((reply) => reply?.outcome),
    ['applied', 'applied'],
    scenario,
  );
  check([...applied].sort(), ['发布一', '发布二'].sort(), '检查是否误去重另一版的任务');
});
