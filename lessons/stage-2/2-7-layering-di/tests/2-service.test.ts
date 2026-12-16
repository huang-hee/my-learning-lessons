import type { FastifyInstance } from 'fastify';
import { test } from 'vitest';
import { createJudgeRepository, judgeClock, judgeIds, type ServiceFactory } from './fakes.ts';
import { findViolations } from './import-graph.ts';
import {
  API_KEYS,
  auth,
  check,
  describeError,
  exported,
  load,
  target,
  targetFile,
} from './support.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const SERVICE = 'session-service.ts';

async function serviceFactory(): Promise<ServiceFactory> {
  const module = await load<Record<string, unknown>>(SERVICE, '第 2 步要建它');
  return exported<ServiceFactory>(module, 'createSessionService', SERVICE);
}

test('标题规则在服务层：不起 HTTP 服务，直接调用服务也会拒绝空白标题和超过 60 个字的标题', async () => {
  const createSessionService = await serviceFactory();
  const repository = createJudgeRepository();
  const service = createSessionService({ repository, now: judgeClock().now, newId: judgeIds() });
  for (const [title, what] of [
    ['   ', '只有空白的标题'],
    ['长'.repeat(61), '61 个字的标题'],
  ] as const) {
    let rejected = false;
    try {
      await service.create('user_1', title);
    } catch {
      rejected = true;
    }
    check(rejected, `服务的 create 收到${what}，应当拒绝（抛错）`, '抛错', '正常返回了');
  }
  check(
    !repository.calls.includes('create'),
    '标题不合格时不应当写进仓储',
    '没有调用 repository.create',
    `调用了：${repository.calls.join('、')}`,
  );
  // 按字符算：60 个表情是 120 个 UTF-16 码元，但只有 60 个字
  const emoji = '😀'.repeat(60);
  try {
    const created = await service.create('user_1', `  ${emoji}  `);
    check(
      created.title === emoji,
      '标题要去掉首尾空白后保存',
      JSON.stringify(emoji.slice(0, 4) + '…'),
      JSON.stringify(created.title),
    );
  } catch (error) {
    check(
      false,
      '60 个表情是 60 个字，应当允许。按 .length 数的是 UTF-16 码元（一个表情算 2），要按字符数：[...title].length',
      '创建成功',
      `抛出了 ${describeError(error)}`,
    );
  }
});

test('依赖从参数传入：服务换成判题自带的仓储、时钟和编号，接口照样工作；仓储出错时回 500', async () => {
  const createSessionService = await serviceFactory();
  const appModule = await load<Record<string, unknown>>('app.ts', '它导出 buildApp');
  const buildApp = exported<
    (options: { sessions: unknown; apiKeys: ReadonlyMap<string, string> }) => FastifyInstance
  >(appModule, 'buildApp', 'app.ts');
  const repository = createJudgeRepository();
  const clock = judgeClock();
  const service = createSessionService({ repository, now: clock.now, newId: judgeIds() });
  const app = buildApp({ sessions: service, apiKeys: API_KEYS });
  try {
    const created = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: auth('alice'),
      payload: { title: '判题的会话' },
    });
    const session = created.json<{ session?: Record<string, string> }>().session;
    check(
      repository.sessions.has('ses_judge_1'),
      'POST /api/sessions 没有写进传给服务的仓储：buildApp 要用传进来的 sessions，服务要用传进来的 repository',
      '判题的仓储里有 ses_judge_1',
      `判题的仓储里有：${[...repository.sessions.keys()].join('、') || '（空）'}，响应 ${created.statusCode} ${created.body}`,
    );
    check(
      session?.['id'] === 'ses_judge_1' && session['created_at'] === clock.times[0],
      '响应里的编号和时间应当来自注入的编号生成器和时钟，而不是服务自己生成',
      `{"id":"ses_judge_1","created_at":"${clock.times[0]}"}`,
      created.body,
    );
    const listed = await app.inject({
      method: 'GET',
      url: '/api/sessions',
      headers: auth('alice'),
    });
    check(
      listed.statusCode === 200 &&
        listed.body.includes('ses_judge_1') &&
        repository.calls.includes('listByOwner'),
      'GET /api/sessions 应当经过服务、从判题的仓储里读出会话',
      '200，列表里有 ses_judge_1',
      `${listed.statusCode} ${listed.body}`,
    );
    const renamed = await app.inject({
      method: 'PATCH',
      url: '/api/sessions/ses_judge_1',
      headers: auth('alice'),
      payload: { title: '改过的标题' },
    });
    const updatedAt = renamed.json<{ session?: Record<string, string> }>().session?.['updated_at'];
    check(
      renamed.statusCode === 200 && updatedAt !== undefined && clock.times.includes(updatedAt),
      '改名后的 updated_at 也应当来自注入的时钟，而不是服务自己取当前时间（new Date()）',
      `updated_at 是注入的时钟给出的时间之一：${clock.times.join('、')}`,
      `${renamed.statusCode} ${renamed.body}`,
    );
  } finally {
    await app.close();
  }

  // 仓储抛出各种值（不一定是 Error），接口都要回 500 和统一的错误格式，原文不能发给客户端
  const secret = '内部令牌 sk-judge-123 已过期';
  for (const [name, value] of [
    ['字符串', secret],
    ['普通对象', { sql: `SELECT '${secret}'` }],
    ['Error', new Error(secret)],
  ] as const) {
    const broken = createJudgeRepository();
    // 故意让仓储抛出不是 Error 的值，模拟第三方库或旧代码的写法
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    broken.get = () => Promise.reject(value);
    const brokenApp = buildApp({
      sessions: createSessionService({
        repository: broken,
        now: judgeClock().now,
        newId: judgeIds(),
      }),
      apiKeys: API_KEYS,
    });
    try {
      const reply = await brokenApp.inject({
        method: 'GET',
        url: '/api/sessions/ses_any',
        headers: auth('alice'),
      });
      let code: unknown;
      try {
        code = reply.json<{ error?: { code?: unknown } }>().error?.code;
      } catch {
        code = undefined;
      }
      check(
        reply.statusCode === 500 && typeof code === 'string' && !reply.body.includes('sk-judge'),
        `仓储抛出了一个${name}，接口应当回 500 和 {"error":{"code",…}}，原文只记进日志。` +
          '错误处理函数遇到不认识的错误时自己回 500，不要再往外抛：' +
          '抛出的不是 Error 时，Fastify 会用 200 把原文发出去；是 Error 时，默认的处理会把 message 原样返回',
        '500，{"error":{"code":…}}，响应里没有原文',
        `${reply.statusCode} ${reply.body.slice(0, 200)}`,
      );
    } finally {
      await brokenApp.close();
    }
  }
});

test('服务层不依赖 HTTP 和具体存储：session-service.ts 不直接或间接导入它们', () => {
  const entry = targetFile(SERVICE);
  check(
    existsSync(entry),
    `还没有 src/${SERVICE}，第 2 步要建它`,
    `有 src/${SERVICE}`,
    '找不到这个文件',
  );
  const violations = findViolations(entry, join(target, 'src'), [
    {
      packages: /^fastify$|^@fastify\//,
      local: /^http\/|^app\.ts$/,
      label: ' HTTP（Fastify、控制器）',
    },
    { packages: /^https?$|^http2$/, label: ' Node 的 HTTP 模块' },
    {
      packages:
        /^sqlite$|^better-sqlite3$|^pg$|^postgres$|^redis$|^drizzle-orm(\/|$)|^fs(\/promises)?$/,
      local: /^repositories\//,
      label: '具体存储（数据库、文件或仓储的实现）',
      allowTypeOnly: true,
    },
    { packages: /^module$/, local: /^main\.ts$/, label: '组装根或 node:module' },
  ]);
  check(
    violations.length === 0,
    `src/${SERVICE} 只应当依赖领域类型和仓储接口，具体用哪种存储由组装根（main.ts）决定。问题出在：\n` +
      violations
        .slice(0, 5)
        .map((v) => `  ${v.chain.join(' → ')}：${v.reason}`)
        .join('\n'),
    '只导入 domain.ts、session-repository.ts、cursor.ts 这类不依赖框架和存储的文件；' +
      '仓储接口放在 repositories/ 下时，用 import type 导入它',
    `${violations.length} 处违规导入`,
  );
});
