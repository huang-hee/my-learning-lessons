import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { generateKeyPair } from 'jose';
import { test } from 'vitest';
import type { LessonFlow } from '../solution/src/app.ts';
import { createAgent, next, signIn } from '../solution/src/agent.ts';
import { openLab } from '../solution/src/lab.ts';

const target =
  process.env.LESSON_TARGET ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
class CheckFailure extends Error {}

async function loadFlow() {
  try {
    return (await import(join(target, 'src/index.ts'))) as LessonFlow;
  } catch {
    throw new CheckFailure(
      '无法载入练习代码，请检查 src/index.ts 的导入和模块初始化\n期望：加载模块后运行登录流程\n实际：加载模块时中断',
    );
  }
}

function check<T>(actual: T, expected: T, context: string) {
  if (isDeepStrictEqual(actual, expected)) return;
  const format = (value: unknown) =>
    inspect(value, { breakLength: Infinity, compact: true, customInspect: false });
  throw new CheckFailure(`${context}\n期望：${format(expected)}\n实际：${format(actual)}`);
}

type Lab = Awaited<ReturnType<typeof openLab>>;

async function withLab(
  run: (lab: Lab, agent: ReturnType<typeof createAgent>) => Promise<void>,
  providerOptions?: Parameters<typeof openLab>[1],
) {
  const lab = await openLab(await loadFlow(), providerOptions);
  try {
    await run(lab, createAgent(lab.origins));
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    throw new CheckFailure(
      '本地登录流程中断\n期望：按入口、身份方、回调的顺序完成请求\n实际：没有收到下一步需要的响应，请先检查上一步的 HTTP 状态',
    );
  } finally {
    await lab.close();
  }
}

test('登录请求带独立的 state、nonce 和 S256 挑战值', async () => {
  const time = Date.now();
  const { publicKey } = await generateKeyPair('ES256');
  const client = {
    issuer: 'http://127.0.0.1:45001',
    id: 'another-client',
    callback: 'http://127.0.0.1:45002/team/callback',
    verificationKey: publicKey,
    now: () => time,
  };
  const flow = await loadFlow();
  try {
    const first = flow.begin(client);
    const second = flow.begin(client);
    const params = first.url.searchParams;
    check(new URL(first.url).origin, client.issuer, '从应用打开身份方');
    check(params.get('client_id'), client.id, '从注册信息取客户端 ID');
    check(params.get('redirect_uri'), client.callback, '从注册信息取回调地址');
    check(params.get('response_type'), 'code', '申请授权码');
    check(
      (params.get('scope') ?? '').split(' ').sort(),
      ['openid', 'policy.read'],
      '声明身份和资源用途',
    );
    check(params.get('code_challenge_method'), 'S256', '声明 PKCE 算法');
    check(/^[A-Za-z0-9._~-]{43,128}$/.test(first.attempt.verifier), true, '生成合法 verifier');
    check(
      params.get('code_challenge') ===
        createHash('sha256').update(first.attempt.verifier).digest('base64url'),
      true,
      '用 verifier 的哈希发起请求',
    );
    check(params.has('code_verifier'), false, '保护 verifier');
    check(Boolean(first.attempt.state && first.attempt.nonce), true, '生成非空的两个随机值');
    check(
      params.get('state') === first.attempt.state && params.get('nonce') === first.attempt.nonce,
      true,
      '把待比对的值送给身份方',
    );
    const values = [
      first.attempt.state,
      first.attempt.nonce,
      first.attempt.verifier,
      second.attempt.state,
      second.attempt.nonce,
      second.attempt.verifier,
    ];
    check(new Set(values).size, values.length, '再次登录生成新的独立随机值');
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    throw new CheckFailure(
      '无法读取登录请求，请检查 begin 的返回值和参数构造\n期望：返回授权 URL 和待保存的登录事务\n实际：调用 begin 或读取返回值时中断',
    );
  }
});

test('授权请求只使用登记的客户端和回调地址', async () => {
  await withLab(async (lab, agent) => {
    const entry = await agent.request(`${lab.apps}/travel/login`);
    const url = next(entry);
    const valid = await agent.request(url);
    check(valid.status, 401, '按登记地址通过授权请求检查并进入模拟确认');
    url.searchParams.set('redirect_uri', `${lab.apps}/finance/callback`);
    const invalid = await agent.request(url);
    check(
      [invalid.status, invalid.headers.get('location')],
      [400, null],
      '身份方拒绝不匹配的登记地址且不跳转',
    );
  });
});

async function pendingCallback(lab: Lab, agent: ReturnType<typeof createAgent>) {
  const start = await agent.request(`${lab.apps}/travel/login`);
  const auth = await agent.request(next(start));
  check(auth.status, 401, '发起尚未确认的登录');
  return next(await agent.request(`${lab.issuer}/idp/confirm`, { method: 'POST' }));
}

test('回调先检查 state 再请求换取令牌', async () => {
  await withLab(async (lab, agent) => {
    const valid = await signIn(agent, `${lab.apps}/travel/login`, lab.issuer);
    check([valid.result.status, lab.metrics.exchanges], [302, 1], '有效回调完成一次令牌交换');
  });
  const invalidStates = {
    missing: '缺少 state',
    mismatch: 'state 不一致',
    duplicate: 'state 重复',
    expired: '登录事务过期',
  };
  for (const [kind, detail] of Object.entries(invalidStates)) {
    await withLab(async (lab, agent) => {
      const callback = await pendingCallback(lab, agent);
      if (kind === 'missing') callback.searchParams.delete('state');
      if (kind === 'mismatch') callback.searchParams.set('state', 'invalid-test-state');
      if (kind === 'duplicate') callback.searchParams.append('state', 'invalid-test-state');
      if (kind === 'expired') lab.advance(121_000);
      const rejected = await agent.request(callback);
      check([rejected.status, lab.metrics.exchanges], [400, 0], `处理无效登录事务（${detail}）`);
      check((await agent.request(`${lab.apps}/travel/me`)).status, 401, '失败回调没有建立应用会话');
    });
  }
});

test('回调绑定发起登录的会话且只处理一次', async () => {
  await withLab(async (lab, agent) => {
    const callback = await pendingCallback(lab, agent);
    const anotherAgent = createAgent(lab.origins);
    check((await anotherAgent.request(callback)).status, 400, '没有登录事务的用户代理访问回调');
    check(lab.metrics.exchanges, 0, '事务缺失时不换令牌');
    check((await agent.request(callback)).status, 302, '在原实例完成回调');
    check((await agent.request(callback)).status, 400, '已完成的事务不能再次处理');
    check(lab.metrics.exchanges, 1, '一次事务只交换一次授权码');
  });
});

test('应用核验 ID Token 后才建立登录会话', async () => {
  const rejectIdentity = (providerOptions: Parameters<typeof openLab>[1], detail: string) =>
    withLab(async (lab, agent) => {
      const { result } = await signIn(agent, `${lab.apps}/travel/login`, lab.issuer);
      check([result.status, lab.metrics.exchanges], [400, 1], `拒绝 ID Token（${detail}）`);
      check((await agent.request(`${lab.apps}/travel/me`)).status, 401, '核验失败后没有应用会话');
    }, providerOptions);

  const invalidClaims: { replacement: Record<string, string | number>; detail: string }[] = [
    { replacement: { iss: 'different-issuer' }, detail: '签发者不匹配' },
    { replacement: { aud: 'different-client' }, detail: '受众不匹配' },
    { replacement: { exp: 1 }, detail: '证明已到期' },
    { replacement: { nonce: 'different-nonce' }, detail: 'nonce 不一致' },
    { replacement: { sub: '' }, detail: '主体标识为空' },
    { replacement: { sub: 42 }, detail: '主体标识不是字符串' },
  ];
  for (const { replacement, detail } of invalidClaims) {
    await rejectIdentity({ idTokenClaims: (claims) => ({ ...claims, ...replacement }) }, detail);
  }

  await rejectIdentity(
    {
      idTokenClaims: (claims) => {
        const withoutIssuedAt = { ...claims };
        delete withoutIssuedAt.iat;
        return withoutIssuedAt;
      },
    },
    '缺少签发时间 iat',
  );
  await rejectIdentity(
    { idTokenClaims: (claims) => ({ ...claims, iat: Number(claims.iat) - 121 }) },
    '签发时间距今已超过两分钟',
  );

  const { privateKey } = await generateKeyPair('ES256');
  await rejectIdentity({ idTokenSigningKey: privateKey }, '签名与登记公钥不匹配');
});

test('两个应用复用身份方会话并各自建立应用会话', async () => {
  await withLab(async (lab, agent) => {
    const first = await signIn(agent, `${lab.apps}/travel/login`, lab.issuer);
    check([first.prompted, first.result.status], [true, 302], '首次登录差旅经过身份确认');
    check((await agent.request(`${lab.apps}/finance/me`)).status, 401, '财务应用尚无自己的会话');
    const second = await signIn(agent, `${lab.apps}/finance/login`, lab.issuer);
    check(
      [second.prompted, second.result.status],
      [false, 302],
      '财务应用复用身份确认并完成自己的回调',
    );
    const travel = await agent.request(`${lab.apps}/travel/me`);
    const finance = await agent.request(`${lab.apps}/finance/me`);
    check([travel.status, finance.status], [200, 200], '分别访问两个应用的会话');
    const anotherAgent = createAgent(lab.origins);
    check(
      (await anotherAgent.request(`${lab.apps}/travel/me`)).status,
      401,
      '独立用户代理没有应用会话',
    );
    check(lab.metrics.exchanges, 2, '两个应用分别完成令牌交换');
  });
});

test('访问令牌过期后刷新并保存轮换的新凭据', async () => {
  await withLab(async (lab, agent) => {
    const { result } = await signIn(agent, `${lab.apps}/travel/login`, lab.issuer);
    check(result.status, 302, '读取差旅制度前先完成登录回调');
    const policy = `${lab.apps}/travel/policy`;
    const initial = await agent.request(policy);
    check(initial.status, 200, '用访问令牌读取差旅制度');
    check(
      await initial.json(),
      { library: 'travel', document: 'expense-policy', version: 2, nightlyLimit: 650 },
      '资源服务返回指定知识库和版本',
    );
    check(lab.metrics.refreshes, 0, '有效访问令牌无需刷新');
    lab.advance(1);
    check((await agent.request(policy)).status, 200, '过了 1 毫秒后访问令牌仍可读资源');
    check(lab.metrics.refreshes, 0, '访问令牌还在有效期，请检查 expires_in 的秒与毫秒换算');
    lab.advance(29_999);
    const parallel = await Promise.all([agent.request(policy), agent.request(policy)]);
    check(
      parallel.map(({ status }) => status),
      [200, 200],
      '到期时的两个并发请求都应刷新后读到资源',
    );
    check(lab.metrics.refreshes, 1, '两个到期请求只成功刷新一次');
    lab.advance(31_000);
    check((await agent.request(policy)).status, 200, '第二次到期后用新凭据刷新并继续读取');
    check(lab.metrics.refreshes, 2, '保存并使用轮换后的刷新令牌');
    lab.advance(601_000);
    check((await agent.request(policy)).status, 401, '应用会话到期后不再自动刷新');
  });
});

test('应用登出撤销本应用的刷新凭据并独立保留身份方会话', async () => {
  await withLab(async (lab, agent) => {
    check(
      (await signIn(agent, `${lab.apps}/travel/login`, lab.issuer)).result.status,
      302,
      '建立差旅会话',
    );
    check(
      (await signIn(agent, `${lab.apps}/finance/login`, lab.issuer)).result.status,
      302,
      '建立财务会话',
    );
    const out = await agent.request(`${lab.apps}/travel/logout`, { method: 'POST' });
    check([out.status, lab.metrics.revocations], [200, 1], '差旅登出时由服务端撤销刷新凭据');
    check((await agent.request(`${lab.apps}/travel/me`)).status, 401, '差旅应用会话已结束');
    check((await agent.request(`${lab.apps}/finance/me`)).status, 200, '财务应用会话仍然有效');
    const resumed = await signIn(agent, `${lab.apps}/travel/login`, lab.issuer);
    check(
      [resumed.prompted, resumed.result.status],
      [false, 302],
      '差旅再次登录可以复用身份方会话',
    );
    await agent.request(`${lab.apps}/travel/logout`, { method: 'POST' });
    await agent.request(`${lab.issuer}/idp/signout`, { method: 'POST' });
    check(
      (await signIn(agent, `${lab.apps}/travel/login`, lab.issuer)).prompted,
      true,
      '清除身份方会话后重新触发身份交互',
    );
    check(
      (await agent.request(`${lab.apps}/finance/me`)).status,
      200,
      '清掉身份方会话不会替财务关闭既有应用会话',
    );
  });
});
