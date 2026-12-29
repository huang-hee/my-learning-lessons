import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Http from '../solution/src/http.ts';
import type * as Inbox from '../solution/src/inbox.ts';
import type * as Module from '../solution/src/index.ts';
import type * as Replay from '../solution/src/replay.ts';
import type * as Store from '../solution/src/store.ts';
import type * as Worker from '../solution/src/worker.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = (name: string) => import(join(target, 'src', name)) as Promise<unknown>;
const { createReceiver } = (await load('index.ts')) as typeof Module;
const { startServer } = (await load('http.ts')) as typeof Http;
const { claim } = (await load('inbox.ts')) as typeof Inbox;
const { replay } = (await load('replay.ts')) as typeof Replay;
const { openStore } = (await load('store.ts')) as typeof Store;
const { processNext } = (await load('worker.ts')) as typeof Worker;

const start = 1_800_000_000_000;
const startSeconds = start / 1000;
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

function sign(secret: Buffer, body: Buffer, at: number | string = startSeconds) {
  const timestamp = String(at);
  const signed = Buffer.concat([Buffer.from(`${timestamp}.`, 'ascii'), body]);
  return { timestamp, signature: createHmac('sha256', secret).update(signed).digest('hex') };
}

type SetupOptions = {
  db?: DatabaseSync;
  source?: string;
  wake?: Module.ReceiverOptions['wake'];
};

async function setup(options: SetupOptions = {}) {
  const { db = openStore(':memory:'), source = 'policy-hub', wake = async () => {} } = options;
  const secret = randomBytes(32);
  const secrets: Buffer[] = [secret];
  const clock = { ms: start };
  const now = () => clock.ms;
  const receiver = await observed('初始化接收器', '创建可调用的接收器', () =>
    createReceiver({ db, source, secrets, now, wake }),
  );
  const receive = (body: Buffer, headers: Module.DeliveryHeaders) =>
    limited(() => receiver(body, headers), '接收器还没有应答');
  const auth = (body: Buffer, at?: number | string) => sign(secret, body, at);
  function run(
    findAffected: Worker.WorkerOptions['findAffected'] = () => Promise.resolve(['answer-1']),
  ) {
    const outcome = observed('领取并处理一个事件', '返回处理结果，不抛异常', () =>
      limited(() => processNext({ db, now, findAffected }), '这个事件还没有处理完'),
    );
    // 有的用例过一会儿才等它：先接住，免得多报一条没人处理的异常。真正等它时照样会抛出
    outcome.catch(() => {});
    return outcome;
  }
  /** 收下一个事件，应答必须是 202 */
  async function deliver(id: string, version = 3) {
    const body = wireEvent(id, version);
    const reply = await observed(`投递事件 ${id}`, '返回 202', () =>
      receive(body, auth(body, Math.floor(clock.ms / 1000))),
    );
    check(reply, { status: 202, outcome: 'accepted' }, `投递事件 ${id}`);
  }
  return { db, receive, auth, secrets, clock, run, deliver };
}

type InboxRow = { event_id: string; status: string; attempts: number };
type TaskRow = { event_id: string; version: number };

function rows(db: DatabaseSync) {
  const all = db.prepare('select event_id, status, attempts from inbox order by rowid').all();
  return (all as InboxRow[]).map((row) => `${row.event_id} ${row.status} ${row.attempts}`);
}

function tasks(db: DatabaseSync) {
  const all = db.prepare('select event_id, version from review_tasks order by id').all();
  return (all as TaskRow[]).map((row) => `${row.event_id} 第 ${row.version} 版`);
}

/** 每条核对任务里记下的受影响的答复 */
function affected(db: DatabaseSync) {
  const all = db.prepare('select affected from review_tasks order by id').all();
  return (all as { affected: string }[]).map((row) => JSON.parse(row.affected) as unknown);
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

/** 限时等结果：一直没有结果时早点停下，说清在等什么，不等到测试框架超时 */
async function limited<T>(call: () => T | Promise<T>, waiting: string): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error(`等了 2 秒，${waiting}`)), 2000);
  try {
    return await Promise.race([call(), late.promise]);
  } finally {
    clearTimeout(timer);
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

test('原始请求体签名正确时收下事件并回 202', async () => {
  const { auth, receive } = await setup();
  const event = wireEvent('发布-有效');
  const scenario = '提交带空白和多字节字符的原始请求体';
  const reply = await observed(scenario, '返回 202 accepted', () => receive(event, auth(event)));
  check(reply, { status: 202, outcome: 'accepted' }, scenario);
});

test('签名缺失、格式错误或原文被改时拒收事件', async () => {
  const { auth, receive } = await setup();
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
    ['只改时间戳并保留原签名', body, { ...valid, timestamp: String(startSeconds + 1) }],
    ['按带加号的时间戳计算有效签名', body, auth(body, `+${startSeconds}`)],
    ['按带前导零的 13 位时间戳计算有效签名', body, auth(body, `000${startSeconds}`)],
  ];
  for (const [scenario, raw, headers] of invalidDeliveries) {
    const reply = await observed(scenario, '返回 401', () => receive(raw, headers));
    check(reply?.status, 401, scenario);
  }
  const scenario = '用大写十六进制写同一个签名';
  const reply = await observed(scenario, '返回 202', () =>
    receive(body, { ...valid, signature: valid.signature.toUpperCase() }),
  );
  check(reply?.status, 202, scenario);
});

test('只接受与接收时间相差至多 300 秒的签名投递', async () => {
  const { auth, receive } = await setup();
  for (const [offset, status] of [
    [-301, 401],
    [301, 401],
    [-300, 202],
    [300, 202],
  ] as const) {
    const body = wireEvent();
    const scenario = `签名时间戳减去接收时间为 ${offset} 秒`;
    const reply = await observed(scenario, `返回 ${status}`, () =>
      receive(body, auth(body, startSeconds + offset)),
    );
    check(reply?.status, status, scenario);
  }
  const body = wireEvent('时间戳含前导零');
  const scenario = '按带前导零的 12 位时间戳计算签名并投递';
  const reply = await observed(scenario, '返回 202', () =>
    receive(body, auth(body, String(startSeconds).padStart(12, '0'))),
  );
  check(reply?.status, 202, scenario);
});

test('验签后拒绝 JSON 无效或字段不符合契约的事件', async () => {
  const { auth, receive, db } = await setup();
  const malformed = Buffer.from('{"id":');
  const invalidUtf8 = Buffer.from(wireEvent('X'));
  invalidUtf8[invalidUtf8.indexOf('X')] = 0xff;
  const unsignedScenario = '签名缺失且正文 JSON 不完整';
  const unsigned = await observed(unsignedScenario, '优先返回 401', () =>
    receive(malformed, { timestamp: String(startSeconds) }),
  );
  check(unsigned?.status, 401, unsignedScenario);
  const invalidBodies: [string, Buffer][] = [
    ['正文的 JSON 不完整', malformed],
    ['正文是 JSON null', Buffer.from('null')],
    ['事件 ID 只有空白', wireEvent('   ')],
    ['事件 ID 是数字，不是字符串', Buffer.from(String(wireEvent('X')).replace('"X"', '7'))],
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
    check(rows(db), [], `${scenario}。检查有没有写进收件表`);
  }
  const good = wireEvent('字段都对');
  const reply = await observed('签名和字段都正确', '返回 202', () => receive(good, auth(good)));
  check(reply?.status, 202, '签名和字段都正确');
});

test('HTTP 入口保留原始字节并拒绝超过 16 KiB 的请求体', async () => {
  const { auth, receive } = await setup();
  // 接收器抛出的异常会被 HTTP 层变成 500，先记下来，说明里要用
  let failure: Error | undefined;
  const recorded: Module.Receiver = async (rawBody, headers) => {
    try {
      return await receive(rawBody, headers);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      throw error;
    }
  };
  const server = await observed('启动 HTTP 接收器', '监听本机回环端口', () =>
    startServer({ receivers: { 'policy-hub': recorded } }),
  );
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
              `${server.origin}/webhooks/policy-hub`,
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
      const thrown = failure;
      if (thrown) await observed(scenario, `返回 HTTP ${status}`, () => Promise.reject(thrown));
      check(actual, status, scenario);
    }
    await send('HTTP 原文', limit, false, 202);
    await send('HTTP 超限', limit + 1, false, 413);
    await send('HTTP 分块原文', limit, true, 202);
    await send('HTTP 分块超限', limit + 1, true, 413);
  } finally {
    await observed('结束 HTTP 测试', '关闭本机回环端口', () => server.close());
  }
});

test('轮换密钥期间新旧两把都能通过，撤掉旧的之后只认新的', async () => {
  const { receive, secrets } = await setup();
  const [oldKey] = secrets as [Buffer];
  const newKey = randomBytes(32);
  async function send(key: Buffer, status: number, scenario: string) {
    const body = wireEvent();
    const reply = await observed(scenario, `返回 ${status}`, () => receive(body, sign(key, body)));
    check(reply?.status, status, scenario);
  }
  await send(oldKey, 202, '轮换前，用旧密钥签名');
  await send(newKey, 401, '轮换前，用还没登记的新密钥签名');
  secrets.splice(0, secrets.length, newKey, oldKey);
  await send(newKey, 202, '两把都登记后，用新密钥签名');
  await send(oldKey, 202, '两把都登记后，用旧密钥签名');
  await send(randomBytes(32), 401, '两把都登记后，用没登记过的密钥签名');
  secrets.splice(0, secrets.length, newKey);
  await send(newKey, 202, '撤掉旧密钥后，用新密钥签名');
  await send(oldKey, 401, '撤掉旧密钥后，用旧密钥签名');
});

test('同一来源的同一事件只收一次，不同来源的编号互不影响', async () => {
  const { db, auth, receive } = await setup();
  const body = wireEvent('串行重复');
  const first = auth(body);
  const initial = await observed('首次投递', '返回 202', () => receive(body, first));
  check(initial, { status: 202, outcome: 'accepted' }, '首次投递');
  const stored = db.prepare('select body from inbox').get()?.['body'];
  check(stored, body.toString('utf8'), '收件表里存的是验过签的原文，空白也不能变');
  for (const [scenario, headers] of [
    ['在时间窗口内原样重送第一包', first],
    ['用新签名重送同一个事件编号', auth(body, startSeconds + 20)],
  ] as const) {
    const reply = await observed(scenario, '返回 200 duplicate', () => receive(body, headers));
    check(reply, { status: 200, outcome: 'duplicate' }, scenario);
  }
  check(rows(db), ['串行重复 pending 0'], '重送之后收件表里的内容');

  const other = await setup({ db, source: 'hr-system' });
  const scenario = '另一个来源发来编号相同的事件';
  const reply = await observed(scenario, '返回 202', () => other.receive(body, other.auth(body)));
  check(reply, { status: 202, outcome: 'accepted' }, scenario);
  check(rows(db).length, 2, '两个来源各留一行');
});

test('先落库再应答：处理多久都不等，写不进去就回 503', async () => {
  const never = Promise.withResolvers<void>();
  let stored: string[] | undefined;
  const { db, auth, receive } = await setup({
    wake() {
      stored ??= rows(db);
      return never.promise;
    },
  });
  const body = wireEvent('慢处理');
  const answered = observed('处理一直没有结束', '返回 202', () => receive(body, auth(body)));
  const waiting = Symbol('还没有应答');
  // 让出二十轮事件循环，足够不等处理的写法给出应答
  async function patience() {
    for (let turn = 0; turn < 20; turn += 1) await setImmediate();
    return waiting;
  }
  const reply = await Promise.race([answered, patience()]);
  check(reply === waiting ? '还在等处理' : reply, { status: 202, outcome: 'accepted' }, '应答');
  await patience();
  check(stored, ['慢处理 pending 0'], '叫醒后台处理时，事件已经在收件表里');

  db.exec(`create trigger disk_full before insert on inbox
           begin select raise(abort, '磁盘满了'); end`);
  const lost = wireEvent('写不进去');
  const scenario = '收件表写不进去';
  const refused = await observed(scenario, '返回 503，让发送方重试', () =>
    receive(lost, auth(lost)),
  );
  check(refused, { status: 503, outcome: 'retry' }, scenario);
});

test('收下之后进程重启，事件仍会处理，而且只处理一次', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lesson-6-10-'));
  const path = join(directory, 'inbox.db');
  try {
    const before = await setup({ db: openStore(path) });
    await before.deliver('重启前收下');
    before.db.close();

    const after = await setup({ db: openStore(path) });
    try {
      const found = () => Promise.resolve(['answer-1', 'answer-2']);
      check(await after.run(found), 'done', '重启后处理收件表里的事件');
      check(await after.run(), 'idle', '再取一次，没有要处理的了');
      check(tasks(after.db), ['重启前收下 第 3 版'], '核对任务');
      check(affected(after.db), [['answer-1', 'answer-2']], '核对任务里要写明受影响的答复');
      check(rows(after.db), ['重启前收下 done 1'], '收件表');
    } finally {
      after.db.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('处理到一半进程没了，租约到期后重做，晚到的旧结果不算数', async () => {
  const { db, clock, run, deliver } = await setup();
  await deliver('中途停住');
  const slow = Promise.withResolvers<string[]>();
  const broken = Promise.withResolvers<string[]>();
  const slowest = Promise.withResolvers<string[]>();

  const first = run(() => slow.promise);
  check(await run(), 'idle', '租约没到期时，别人领不到');
  clock.ms += 59_000;
  check(await run(), 'idle', '租约还剩 1 秒时，别人领不到');
  clock.ms += 2_000;
  const second = run(() => broken.promise);
  slow.resolve(['answer-old']);
  check(await first, 'lost', '第二次正在处理时，第一次的结果晚到，要作废');
  check(tasks(db), [], '作废的结果不能写进核对任务');
  clock.ms += 61_000;
  const third = run(() => slowest.promise);
  broken.reject(new Error('晚到的失败'));
  check(await second, 'lost', '第三次正在处理时，第二次的失败晚到，也不能改状态');
  check(rows(db), ['中途停住 processing 3'], '第三次还在处理');
  clock.ms += 61_000;
  check(await run(() => Promise.resolve(['answer-new'])), 'done', '租约又到期后，第四次领取并完成');
  slowest.resolve(['answer-late']);
  check(await third, 'lost', '已经完成之后，第三次的结果才到');
  check(rows(db), ['中途停住 done 4'], '收件表');
  check(tasks(db), ['中途停住 第 3 版'], '核对任务只有一条');
  check(affected(db), [['answer-new']], '核对任务里是第四次的结果');
});

test('处理失败后隔一段时间重试，用完次数进死信，人工重放后能完成', async () => {
  const { db, clock, run, deliver } = await setup();
  await deliver('总是失败');
  const failing = () => Promise.reject(new Error('答复库连不上'));
  for (const [attempt, seconds] of [
    [1, 10],
    [2, 20],
    [3, 40],
  ] as const) {
    check(await run(failing), 'retry', `第 ${attempt} 次失败`);
    clock.ms += seconds * 1000 - 1;
    check(await run(failing), 'idle', `第 ${attempt} 次失败后不到 ${seconds} 秒，还不能重试`);
    clock.ms += seconds * 500 + 1; // 允许等待时间多出一半的抖动
  }
  check(await run(failing), 'dead', '第 4 次失败，次数用完');
  check(rows(db), ['总是失败 dead 4'], '收件表');
  const reason = db.prepare('select error from inbox').get()?.['error'];
  check(reason, '答复库连不上', '死信里记着最近一次失败的原因');
  clock.ms += 86_400_000;
  check(await run(), 'idle', '死信不会自己再处理');
  check(replay(db, 'policy-hub', '总是失败', clock.ms), true, '人工放回去');
  check(await run(), 'done', '放回去之后处理成功');
  check(tasks(db), ['总是失败 第 3 版'], '核对任务');

  await deliver('每次都崩', 4);
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const job = await observed('领取', '领到一件', () => claim(db, clock.ms));
    check(job?.attempts, attempt, `第 ${attempt} 次领取之后进程就没了`);
    clock.ms += 61_000;
  }
  check(await run(), 'idle', '四次都没处理完，不再交给下一个');
  check(rows(db)[1], '每次都崩 dead 4', '进了死信');
});

test('核对任务和完成标记一起成功、一起失败', async () => {
  const { db, clock, run, deliver } = await setup();
  await deliver('写到一半');
  for (const [name, event, detail] of [
    ['no_done', `update of status on inbox when new.status = 'done'`, '标记完成时失败'],
    ['no_task', 'insert on review_tasks', '新增核对任务时失败'],
  ] as const) {
    db.exec(`create trigger ${name} before ${event} begin select raise(abort, '写入失败'); end`);
    check(await run(), 'retry', detail);
    check(tasks(db), [], `${detail}，核对任务也不能留下`);
    check(rows(db)[0]?.split(' ')[1], 'pending', `${detail}，事件要留着重试`);
    db.exec(`drop trigger ${name}`);
    clock.ms += 60_000;
  }
  check(await run(), 'done', '恢复之后重试');
  check(tasks(db), ['写到一半 第 3 版'], '核对任务只有一条');
});

test('旧版本晚到时标记完成，但不新建核对任务', async () => {
  const { db, run, deliver } = await setup();
  await deliver('第五版', 5);
  check(await run(), 'done', '先处理第 5 版');
  await deliver('第四版', 4);
  check(await run(), 'stale', '第 4 版晚到');
  await deliver('第六版', 6);
  check(await run(), 'done', '再来第 6 版');
  await deliver('第六版换了编号', 6);
  check(await run(), 'stale', '同一版换一个事件编号又来一次');
  check(tasks(db), ['第五版 第 5 版', '第六版 第 6 版'], '核对任务');
  check(
    rows(db),
    ['第五版 done 1', '第四版 done 1', '第六版 done 1', '第六版换了编号 done 1'],
    '四个事件都处理完了',
  );

  const other = await setup({ db, source: 'hr-system' });
  await other.deliver('别处的第一版', 1);
  check(await other.run(), 'done', '另一个来源的第 1 版，和这边的版本号无关');
});
