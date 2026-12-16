/* eslint-disable @typescript-eslint/prefer-promise-reject-errors -- 判题故意让仓储抛出不是 Error 的值 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, test } from 'vitest';
import {
  buildJudgeApp,
  call,
  memoryRepository,
  unifiedProblem,
  type Model,
  type Repository,
} from './harness.ts';
import { auth, check, describeError, exported, load } from './support.ts';

function expectUnified(
  reply: { status: number; text: string },
  status: number,
  code: string,
  what: string,
  problem: string | null,
): void {
  check(
    reply.status === status && problem === null,
    `${what}应当返回 ${status}，统一的错误格式${problem === null ? '' : `（${problem}）`}`,
    `${status} {"error":{"code":"${code}","message":"…"}}`,
    `${reply.status} ${reply.text}`,
  );
}

test('格式错误的 JSON、不存在的接口也返回统一格式的错误', async () => {
  const { app } = await buildJudgeApp();
  const broken = await call(app, 'POST', '/api/sessions', { raw: '{"title": ' });
  expectUnified(
    broken,
    400,
    'invalid_request',
    '请求体不是合法的 JSON 时',
    unifiedProblem(broken, 'invalid_request'),
  );
  const empty = await call(app, 'POST', '/api/sessions', { raw: '' });
  expectUnified(
    empty,
    400,
    'invalid_request',
    '声明了 JSON 却没有请求体时',
    unifiedProblem(empty, 'invalid_request'),
  );
  for (const url of ['/api/no-such-route', '/no-such-page']) {
    const missing = await call(app, 'GET', url);
    expectUnified(
      missing,
      404,
      'not_found',
      `GET ${url} 这个不存在的接口`,
      unifiedProblem(missing, 'not_found'),
    );
  }
});

test('会话不存在或属于别人返回 404 not_found，会话正在生成回复时返回 409 session_busy', async () => {
  let started!: () => void;
  const startedOnce = new Promise<void>((resolve) => (started = resolve));
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const slow: Model = async function* () {
    started();
    yield '想';
    await finished;
    yield '好了';
  };
  const { app } = await buildJudgeApp({ model: slow });
  const created = await call(app, 'POST', '/api/sessions', { payload: { title: 'alice 的会话' } });
  const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
  for (const [what, reply] of [
    ['bob 读 alice 的会话', await call(app, 'GET', `/api/sessions/${id}`, { user: 'bob' })],
    ['读不存在的会话', await call(app, 'GET', '/api/sessions/ses_missing')],
  ] as const) {
    expectUnified(reply, 404, 'not_found', what, unifiedProblem(reply, 'not_found'));
  }
  const first = call(app, 'POST', `/api/sessions/${id}/reply`);
  await Promise.race([startedOnce, new Promise((resolve) => setTimeout(resolve, 5000))]);
  try {
    const second = await call(app, 'POST', `/api/sessions/${id}/reply`);
    expectUnified(
      second,
      409,
      'session_busy',
      '同一个会话的回复还没生成完，又请求一次时',
      unifiedProblem(second, 'session_busy'),
    );
  } finally {
    finish();
    await first;
  }
});

const SQL_TEXT = "SELECT * FROM sessions WHERE owner_id = 'user_alice'";
const sensitive = [
  'SELECT',
  'no such table',
  'ECONNRESET',
  'leaked-string',
  'leaked_column',
  '    at ',
  '"stack"',
];

/** get 抛出指定的东西，其余方法正常 */
function failingGet(thrown: () => unknown): Repository {
  const repository = memoryRepository();
  repository.get = () => Promise.reject(thrown());
  return repository;
}

const sqliteDir = mkdtempSync(join(tmpdir(), 'lesson-2-8-'));
afterAll(() => rmSync(sqliteDir, { recursive: true, force: true }));

test('未知异常返回 500 internal_error，响应里没有原文、堆栈和 SQL，抛出的不是 Error 也一样', async () => {
  const cases: [string, Repository][] = [
    [
      '数据库报错（带 SQL 和原因链的 Error）',
      failingGet(
        () => new Error(`查询失败：${SQL_TEXT}`, { cause: new Error('ECONNRESET 连接被重置') }),
      ),
    ],
    ['抛出的是字符串', failingGet(() => 'leaked-string')],
    ['抛出的是 undefined', failingGet(() => undefined)],
    ['抛出的是普通对象', failingGet(() => ({ sql: 'SELECT leaked_column FROM sessions' }))],
  ];
  // 真的 SQLite：建好会话后从外面把消息表删掉，再读消息
  const sqliteModule = await load<Record<string, unknown>>(
    'repositories/sqlite.ts',
    '它在起始代码里',
  );
  const createSqlite = exported<(path: string) => Repository & { close(): void }>(
    sqliteModule,
    'createSqliteSessionRepository',
    'repositories/sqlite.ts',
  );
  const dbPath = join(sqliteDir, 'sessions.db');
  const sqlite = createSqlite(dbPath);
  try {
    const { app } = await buildJudgeApp({ repository: sqlite });
    const created = await call(app, 'POST', '/api/sessions', { payload: { title: '会话' } });
    const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
    const outside = new DatabaseSync(dbPath);
    outside.exec('drop table messages');
    outside.close();
    const reply = await call(app, 'GET', `/api/sessions/${id}/messages`);
    checkSafe('SQLite 报错（no such table: messages）', reply);
  } finally {
    sqlite.close();
  }
  for (const [what, repository] of cases) {
    const { app } = await buildJudgeApp({ repository });
    let reply;
    try {
      reply = await call(app, 'GET', '/api/sessions/ses_any');
    } catch (error) {
      check(false, `${what}时服务崩了`, '返回 500', `抛出了 ${describeError(error)}`);
      return;
    }
    checkSafe(what, reply);
    const health = await call(app, 'GET', '/healthz');
    check(
      health.status === 200,
      `${what}之后服务不能再用了`,
      'GET /healthz 返回 200',
      `${health.status} ${health.text}`,
    );
  }
});

function checkSafe(what: string, reply: { status: number; text: string; body: unknown }): void {
  const problem = unifiedProblem({ ...reply, headers: {} }, 'internal_error');
  expectUnified(reply, 500, 'internal_error', `${what}时`, problem);
  const leaked = sensitive.filter((text) => reply.text.includes(text));
  check(
    leaked.length === 0,
    `${what}时，响应把内部信息带给了调用方（${leaked.join('、')}）。对外只说「服务内部出错了」，原文留给日志`,
    '响应里没有错误原文、堆栈和 SQL',
    reply.text,
  );
}

test('未知异常的日志里有完整的原因链和请求编号，请求编号和响应头 x-request-id 一致；客户端中途断开不记 error', async () => {
  const repository = failingGet(
    () => new Error(`查询失败：${SQL_TEXT}`, { cause: new Error('ECONNRESET 连接被重置') }),
  );
  const { app, logs } = await buildJudgeApp({ repository });
  const reply = await call(app, 'GET', '/api/sessions/ses_any', {
    headers: { 'x-request-id': 'judge-req-7' },
  });
  check(
    reply.headers['x-request-id'] === 'judge-req-7',
    '响应头 x-request-id 应当沿用请求带来的编号',
    'judge-req-7',
    String(reply.headers['x-request-id']),
  );
  const errors = logs
    .map((line) => JSON.parse(line) as { level?: number; reqId?: string })
    .filter((entry) => (entry.level ?? 0) >= 50);
  const text = JSON.stringify(errors);
  check(
    errors.length > 0,
    '出了未知异常，日志里却没有 error 级别的记录。自己写的错误处理函数要自己记日志（request.log.error）',
    '一条 level 为 50 的日志',
    `一共 ${logs.length} 行日志，没有 error 级别的`,
  );
  check(
    errors.every((entry) => entry.reqId === 'judge-req-7'),
    '错误日志要带上这次请求的编号（用 request.log 记，Fastify 会自动加 reqId）',
    'reqId 为 judge-req-7',
    errors.map((entry) => String(entry.reqId)).join('、'),
  );
  const missing = [
    ['错误原文', 'SELECT * FROM sessions'],
    ['cause 里的原因', 'ECONNRESET'],
    ['堆栈', '    at '],
  ].filter(([, needle]) => !text.includes(needle!.replace('    at ', 'at ')));
  check(
    missing.length === 0,
    `错误日志缺了${missing.map(([name]) => name).join('、')}。把原来的错误（连同 cause）交给 err 字段记下来`,
    '错误原文、cause 和堆栈都在日志里',
    text.slice(0, 300),
  );

  // 客户端在流进行中断开：模型被取消，这是正常情况，不是程序的错
  let finished = false;
  const waiting: Model = async function* ({ signal }) {
    try {
      yield '一';
      await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    } finally {
      finished = true;
    }
  };
  const stream = await buildJudgeApp({ model: waiting });
  try {
    const created = await call(stream.app, 'POST', '/api/sessions', { payload: { title: '会话' } });
    const id = (created.body as { session?: { id?: string } } | null)?.session?.id ?? '';
    const before = stream.logs.length;
    const address = await stream.app.listen({ port: 0, host: '127.0.0.1' });
    const controller = new AbortController();
    const response = await fetch(`${address}/api/sessions/${id}/reply`, {
      method: 'POST',
      headers: auth('alice'),
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    await reader?.read();
    controller.abort();
    const deadline = Date.now() + 2000;
    while (!finished && Date.now() < deadline) await sleep(10);
    await sleep(50);
    const errorsAfter = stream.logs
      .slice(before)
      .map((line) => JSON.parse(line) as { level?: number; msg?: string; err?: { type?: string } })
      .filter((entry) => (entry.level ?? 0) >= 50);
    check(
      finished && errorsAfter.length === 0,
      finished
        ? '客户端在回复流进行中断开（用户点了「停止」），日志里多了 error 级别的记录。' +
            '断开时模型被取消、抛出 AbortError，这是正常情况：流里接住错误时先看 signal.aborted，是客户端走了就直接结束，不记日志'
        : '客户端在回复流进行中断开，2 秒后模型还没结束：断开时要取消交给模型的 signal',
      '模型被取消，没有 error 级别的日志',
      finished
        ? errorsAfter
            .map((entry) => `${entry.msg ?? ''} ${entry.err?.type ?? ''}`.trim())
            .join('；')
        : '模型还在等',
    );
  } finally {
    await stream.app.close();
  }
});
