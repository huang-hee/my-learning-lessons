import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import { contractSchema, validate } from '../dev/validate.ts';
import type * as Module from '../solution/src/index.ts';
import type { CoreEvent, EventEnvelope, RunRequest, Submission } from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const learner = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

const show = (value: unknown) => inspect(value, { breakLength: Infinity, depth: 5 });

function fail(what: string, expected: string, actual: string, cause?: unknown): never {
  throw new Error(`${what}\n期望：${expected}\n实际：${actual}`, { cause });
}

/** 调用被测函数；抛出异常时也写成三段 */
function call<T>(what: string, expected: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(what, expected, `抛出异常 ${message}`, error);
  }
}

function check(what: string, expected: unknown, run: () => unknown): void {
  const actual = call(what, show(expected), run);
  if (!isDeepStrictEqual(actual, expected)) fail(what, show(expected), show(actual));
}

const context = {
  requestId: 'req-test',
  tenantId: 'acme',
  subjectId: 'operator-7',
  scopes: ['runs:read', 'knowledge:read'],
};

test('请求上下文的 Schema 收下合格的，拒绝缺字段、多字段和类型不对的', () => {
  const judge = (data: unknown) =>
    validate(learner.contextSchema, data) === null ? '合格' : '不合格';
  const accepted: [string, object][] = [
    ['四个必填字段都有', context],
    ['权限是空数组，表示什么都不能做', { ...context, scopes: [] }],
    ['带着凭据过期时间', { ...context, credentialExpiresAt: 1_893_456_000 }],
    ['凭据过期时间是 0，表示早就过期', { ...context, credentialExpiresAt: 0 }],
  ];
  for (const [name, data] of accepted) {
    check(`${name}：${show(data)}`, '合格', () => judge(data));
  }
  const rejected: [string, unknown][] = [
    ...Object.keys(context).map((key): [string, unknown] => [
      `少了 ${key}`,
      Object.fromEntries(Object.entries(context).filter(([name]) => name !== key)),
    ]),
    ['scopes 是字符串', { ...context, scopes: 'runs:read' }],
    ['scopes 里有数字', { ...context, scopes: ['runs:read', 7] }],
    ['租户是空字符串', { ...context, tenantId: '' }],
    ['过期时间是字符串', { ...context, credentialExpiresAt: '1893456000' }],
    ['过期时间是负数', { ...context, credentialExpiresAt: -1 }],
    ['过期时间不是整数', { ...context, credentialExpiresAt: 1.5 }],
    ['多了没约定过的 isAdmin', { ...context, isAdmin: true }],
    ['整份是数组', [context]],
  ];
  for (const [name, data] of rejected) {
    check(`${name}：${show(data)}`, '不合格', () => judge(data));
  }
});

test('上下文不合格时返回公共错误体，JSON 写坏了也不抛异常', () => {
  for (const credentialExpiresAt of [1_893_456_000, 0]) {
    const full = { ...context, credentialExpiresAt };
    check(
      `收到一份合格的上下文，凭据过期时间是 ${credentialExpiresAt}，每个字段都要保留。`,
      { ok: true, context: full },
      () => learner.readContext(JSON.stringify(full), 'req-server', validate),
    );
  }
  const bad: [string, string][] = [
    ['scopes 是字符串', JSON.stringify({ ...context, scopes: 'runs:read' })],
    ['内容是 null', 'null'],
    ['JSON 只传了一半', JSON.stringify(context).slice(0, 30)],
    ['内容是空的', ''],
  ];
  for (const [name, text] of bad) {
    const what = `${name}，服务端给这次请求的编号是 req-server。`;
    const wanted = 'ok 为 false，body 符合契约里的错误响应';
    const result = call(what, wanted, () => learner.readContext(text, 'req-server', validate));
    if (result?.ok !== false) fail(what, wanted, show(result));
    const problem = validate(contractSchema('error-response'), result.body);
    if (problem !== null) fail(what, wanted, `body 是 ${show(result.body)}，${problem}`);
    const { code, requestId, retryable } = result.body.error;
    check(what, { code: 'unauthorized', requestId: 'req-server', retryable: false }, () => ({
      code,
      requestId,
      retryable,
    }));
  }
});

/** 把几项拼成一个字符串时常用的分隔符，空串表示直接相接 */
const separators = [':', '::', '|', '#', '', '/', '-', '_', ',', ' ', '\n'];
const joined = (mark: string) => (mark === '' ? '直接相接' : `用 ${show(mark)} 拼起来`);

test('内容一样的请求指纹相同，内容不同的指纹不同', () => {
  const base: RunRequest = { sessionId: 's-1', input: '导出工资汇总', projectId: 'p-1' };
  const plain: RunRequest = { sessionId: 's-1', input: '导出工资汇总' };
  const compare = (left: RunRequest, right: RunRequest) => () =>
    learner.requestHash(left) === learner.requestHash(right) ? '指纹相同' : '指纹不同';
  const same: [string, RunRequest, RunRequest][] = [
    ['字段换了顺序', base, { projectId: 'p-1', input: '导出工资汇总', sessionId: 's-1' }],
    ['输入首尾多了空白', base, { ...base, input: ' 导出工资汇总\n' }],
    ['没选项目：一次省略，一次写成 null', plain, { ...plain, projectId: null }],
  ];
  for (const [name, left, right] of same) {
    check(`${name}：${show(left)} 和 ${show(right)}`, '指纹相同', compare(left, right));
  }
  const different: [string, RunRequest, RunRequest][] = [
    ['输入不同', base, { ...base, input: '导出工资明细' }],
    ['会话不同', base, { ...base, sessionId: 's-2' }],
    ['项目不同', base, { ...base, projectId: 'p-2' }],
    ['一次选了项目，一次没选', base, plain],
    ['输入中间少了一个空格', { ...base, input: '删除 a b' }, { ...base, input: '删除 ab' }],
    ['输入的大小写不同', { ...base, input: '导出 Q1' }, { ...base, input: '导出 q1' }],
    ...separators.flatMap((mark): [string, RunRequest, RunRequest][] => [
      [
        `会话和输入${joined(mark)}恰好一样`,
        { sessionId: 's-1', input: `1${mark}导出` },
        { sessionId: `s-1${mark}1`, input: '导出' },
      ],
      [
        `输入和项目${joined(mark)}恰好一样`,
        { sessionId: 's-1', input: `导出${mark}p`, projectId: 'p-1' },
        { sessionId: 's-1', input: '导出', projectId: `p${mark}p-1` },
      ],
    ]),
  ];
  for (const [name, left, right] of different) {
    check(`${name}：${show(left)} 和 ${show(right)}`, '指纹不同', compare(left, right));
  }
});

const submission: Submission = {
  tenantId: 'acme',
  subjectId: 'alice',
  operation: 'runs.create',
  key: 'order-1',
  requestHash: 'hash-a',
};

function open(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  call('用 createTable 建表。', '建表成功', () => db.exec(learner.createTable));
  return db;
}

test('同一个人用同一个键重发，拿回原来的运行', () => {
  const db = open();
  check('alice 第一次提交，新运行编号 run-1。', { status: 201, runId: 'run-1' }, () =>
    learner.submitOnce(db, submission, 'run-1'),
  );
  for (const runId of ['run-2', 'run-3']) {
    check(
      `alice 没收到应答，用原来的键和内容重发，这次准备的编号是 ${runId}。`,
      { status: 200, runId: 'run-1' },
      () => learner.submitOnce(db, submission, runId),
    );
  }
  db.close();
});

test('租户、用户、操作有一项不同，用了同名的键也各建各的运行', () => {
  const others: [string, Partial<Submission>][] = [
    ['同公司的 bob', { subjectId: 'bob' }],
    ['另一家公司的 alice', { tenantId: 'globex' }],
    ['alice 在创建工单，不是创建运行', { operation: 'tasks.create' }],
    ['alice 换了一个键', { key: 'order-2' }],
  ];
  const db = open();
  learner.submitOnce(db, submission, 'run-1');
  others.forEach(([name, change], index) => {
    const runId = `run-${index + 2}`;
    check(
      `alice 已经用键 order-1 建了 run-1。${name}：${show({ ...submission, ...change })}`,
      { status: 201, runId },
      () => learner.submitOnce(db, { ...submission, ...change }, runId),
    );
  });
  // 每个人都重发一遍：读的时候少一个条件，就会有人拿到别人的运行
  const all: [string, Partial<Submission>][] = [['最早的 alice', {}], ...others];
  all.forEach(([name, change], index) => {
    check(
      `都建完以后，每个人重发自己的请求。${name}：${show({ ...submission, ...change })}`,
      { status: 200, runId: `run-${index + 1}` },
      () => learner.submitOnce(db, { ...submission, ...change }, `run-again-${index + 1}`),
    );
  });
  // 几项拼成一个字符串时会相撞的三组：按租户、用户、操作、键的顺序拼；用户和键挨着；租户和用户挨着
  let count = 100;
  for (const mark of separators) {
    const pairs: [Partial<Submission>, Partial<Submission>][] = [
      [
        { subjectId: 'ops', key: `runs.create${mark}42` },
        { subjectId: `ops${mark}runs.create`, key: '42' },
      ],
      [
        { subjectId: 'ops', key: `north${mark}42` },
        { subjectId: `ops${mark}north`, key: '42' },
      ],
      [
        { tenantId: 'eu', subjectId: `hr${mark}lin`, key: 'order-9' },
        { tenantId: `eu${mark}hr`, subjectId: 'lin', key: 'order-9' },
      ],
    ];
    for (const [left, right] of pairs) {
      count += 1;
      const first = { ...submission, ...left };
      const second = { ...submission, ...right };
      learner.submitOnce(db, first, `run-${count}-a`);
      check(
        `已经有了 ${show(first)}，另一个人提交 ${show(second)}。几项${joined(mark)}会变得一样，它们却是两次提交。`,
        { status: 201, runId: `run-${count}-b` },
        () => learner.submitOnce(db, second, `run-${count}-b`),
      );
    }
  }
  db.close();
});

test('同一个键换了内容，返回冲突，原来的运行不受影响', () => {
  const db = open();
  learner.submitOnce(db, submission, 'run-1');
  check(
    'alice 用同一个键提交了另一份内容（指纹从 hash-a 变成 hash-b）。',
    { status: 409, code: 'idempotency_conflict' },
    () => learner.submitOnce(db, { ...submission, requestHash: 'hash-b' }, 'run-2'),
  );
  check('冲突之后，alice 重发原来的内容。', { status: 200, runId: 'run-1' }, () =>
    learner.submitOnce(db, submission, 'run-3'),
  );
  db.close();
});

const writes = /\b(INSERT|REPLACE)\b/i;

/** 第一次执行 INSERT 之前先放另一个请求进来，每次都能重现「两个请求同时到达」 */
class RacingDatabase extends DatabaseSync {
  before: (() => void) | undefined;

  private interrupt(): void {
    const before = this.before;
    this.before = undefined;
    before?.();
  }

  override exec(sql: string): void {
    if (writes.test(sql)) this.interrupt();
    super.exec(sql);
  }

  override prepare(sql: string) {
    const statement = super.prepare(sql);
    if (!writes.test(sql)) return statement;
    for (const method of ['run', 'get', 'all'] as const) {
      const original = statement[method].bind(statement) as (...args: unknown[]) => unknown;
      Object.defineProperty(statement, method, {
        value: (...args: unknown[]) => {
          this.interrupt();
          return original(...args);
        },
      });
    }
    return statement;
  }
}

test('两个请求同时到达，只建一个运行', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mll-12-3-'));
  const path = join(dir, 'bff.sqlite');
  const db = new RacingDatabase(path);
  const other = new DatabaseSync(path);
  const what =
    '同一个请求被发了两次。第一次正要写入时，第二次先写了进去（两条连接打开同一个库文件）。';
  try {
    call('用 createTable 建表。', '建表成功', () => db.exec(learner.createTable));
    let second: Module.Outcome | undefined;
    db.before = () => {
      try {
        second = learner.submitOnce(other, submission, 'run-second');
      } catch {
        // 第一次用事务锁住了库，第二次等它做完再来
      }
    };
    const expected = '一次 201、一次 200，两次拿到同一个运行编号';
    const first = call(what, expected, () => learner.submitOnce(db, submission, 'run-first'));
    second ??= call(what, expected, () => learner.submitOnce(other, submission, 'run-second'));
    const outcomes = [first, second];
    const runIds = new Set(outcomes.map((item) => ('runId' in item ? item.runId : item.code)));
    const statuses = outcomes.map(({ status }) => status).sort((left, right) => left - right);
    if (!isDeepStrictEqual(statuses, [200, 201]) || runIds.size !== 1) {
      fail(what, expected, `第一次 ${show(first)}，第二次 ${show(second)}`);
    }
  } finally {
    db.close();
    other.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const core: CoreEvent = {
  seq: 7,
  run_id: 'run-4',
  type: 'tool.completed',
  at: '2030-01-01T08:00:00+08:00',
  data: { call_id: 'call-1', result: { value: 42 } },
};
const owner = { runId: 'run-4', requestId: 'req-test', tenantId: 'acme' };
const envelope: EventEnvelope = {
  version: 1,
  eventId: 'run-4:7',
  eventType: 'tool.completed',
  seq: 7,
  occurredAt: '2030-01-01T00:00:00.000Z',
  requestId: 'req-test',
  runId: 'run-4',
  tenantId: 'acme',
  data: { call_id: 'call-1', result: { value: 42 } },
};

/** 每一项都和上面那条不同，时间换了时区还跨了一天 */
const nextCore: CoreEvent = {
  seq: 12,
  run_id: 'run-9',
  type: 'message.delta',
  at: '2030-03-04T20:02:03-05:00',
  data: { message_id: 'msg-2', delta: '工单已经建好' },
};
const nextOwner = { runId: 'run-9', requestId: 'req-next', tenantId: 'globex' };
const nextEnvelope: EventEnvelope = {
  version: 1,
  eventId: 'run-9:12',
  eventType: 'message.delta',
  seq: 12,
  occurredAt: '2030-03-05T01:02:03.000Z',
  requestId: 'req-next',
  runId: 'run-9',
  tenantId: 'globex',
  data: { message_id: 'msg-2', delta: '工单已经建好' },
};

test('Agent Core 的事件换成公共信封，重复转换得到同一个 eventId', () => {
  for (const time of ['第一次', '断线后重新读到，再']) {
    for (const [event, run, expected] of [
      [core, owner, envelope],
      [nextCore, nextOwner, nextEnvelope],
    ] as const) {
      check(`${time}转换 ${show(event)}，运行属于 ${show(run)}`, expected, () =>
        learner.toEnvelope(event, run),
      );
    }
  }
});

test('序号、时间或所属运行不对的事件不转换', () => {
  const bad: [string, CoreEvent][] = [
    ...[0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1].map((seq): [string, CoreEvent] => [
      `序号是 ${seq}`,
      { ...core, seq },
    ]),
    ['时间是「昨天」', { ...core, at: '昨天' }],
    ['事件属于 run-5，正在读的是 run-4', { ...core, run_id: 'run-5' }],
  ];
  for (const [name, event] of bad) {
    let actual: string;
    try {
      actual = `转换成了 ${show(learner.toEnvelope(event, owner))}`;
    } catch {
      continue;
    }
    fail(`${name}。`, '抛出异常', actual);
  }
});

test('版本 1 的事件多了字段照常处理，缺了字段或类型不对的不处理', () => {
  for (const [name, expected, data] of [
    ['和约定的一模一样', envelope, envelope],
    ['生产方后来加了 region 字段', envelope, { ...envelope, region: 'cn-east' }],
    ['另一次运行的，也多了 region 字段', nextEnvelope, { ...nextEnvelope, region: 'cn-east' }],
  ] as const) {
    const what = `旧客户端收到版本 1 的事件，${name}。`;
    const result = call(what, "kind 为 'event'", () => learner.readEvent(data, validate));
    if (result?.kind !== 'event') fail(what, "kind 为 'event'", show(result));
    // 只核对约定过的字段，多出来的 region 留着或去掉都行
    const received = Object.fromEntries(
      Object.keys(expected).map((key) => [key, result.event?.[key as keyof EventEnvelope]]),
    );
    check(what, expected, () => received);
  }
  for (const [name, data] of [
    ...Object.keys(envelope).map(
      (key) => [`少了 ${key}`, { ...envelope, [key]: undefined }] as const,
    ),
    ['seq 是字符串', { ...envelope, seq: '7' }] as const,
    ['data 是字符串', { ...envelope, data: 'ok' }] as const,
    ['收到的是 null', null] as const,
  ]) {
    // 经过一次 JSON，和网络上收到的一样：值为 undefined 的字段不存在
    const received = JSON.parse(JSON.stringify(data)) as unknown;
    check(
      `旧客户端收到的事件${name}。`,
      'invalid',
      () => learner.readEvent(received, validate).kind,
    );
  }
});

test('版本不认识的事件单独报告，不当成坏数据', () => {
  for (const [name, data] of [
    ['字段看着都一样', { ...envelope, version: 2 }],
    ['seq 改成了字符串，还少了 data', { ...envelope, version: 3, seq: '7', data: undefined }],
  ] as const) {
    check(
      `只认识版本 1 的客户端收到版本 ${data.version} 的事件，${name}。`,
      { kind: 'unsupported', version: data.version },
      () => learner.readEvent(data, validate),
    );
  }
});
