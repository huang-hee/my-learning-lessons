import { createHash, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { generateKeyPair } from 'jose';
import type { JWTPayload } from 'jose';
import { test } from 'vitest';
import { createAgent, next, signIn } from '../solution/src/agent.ts';
import type { LessonFlow } from '../solution/src/app.ts';
import { json } from '../solution/src/http.ts';
import { openLab } from '../solution/src/lab.ts';
import type { LabOptions } from '../solution/src/lab.ts';
import type { Client } from '../solution/src/protocol.ts';

const target =
  process.env.LESSON_TARGET ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 三段式的失败说明：发生了什么、期望、实际 */
class CheckFailure extends Error {}

const format = (value: unknown) =>
  inspect(value, { breakLength: Infinity, compact: true, customInspect: false });

function check<T>(actual: T, expected: T, context: string, hint = '') {
  if (isDeepStrictEqual(actual, expected)) return;
  throw new CheckFailure(
    `${context}\n期望：${format(expected)}\n实际：${format(actual)}${hint && `。${hint}`}`,
  );
}

/** 几句补充说明连起来，空的不要，免得多出一个句号 */
const notes = (...parts: string[]) => parts.filter(Boolean).join('。');

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : format(error));

async function loadFlow() {
  let flow: LessonFlow;
  try {
    flow = (await import(join(target, 'src/index.ts'))) as LessonFlow;
  } catch (error) {
    throw new CheckFailure(
      `载入 src/index.ts 时就出错了\n期望：能载入，再走登录流程\n实际：${reasonOf(error)}`,
    );
  }
  for (const name of [
    'discover',
    'begin',
    'complete',
    'renew',
    'revoke',
    'verifyLogout',
  ] as const) {
    check(typeof flow[name], 'function', `src/index.ts 要导出 ${name}`);
  }
  return flow;
}

type Agent = ReturnType<typeof createAgent>;
interface Setup {
  lab: Awaited<ReturnType<typeof openLab>>;
  agent: Agent;
  travel: string;
  finance: string;
  /** 登录差旅，没有成功时说明原因 */
  login: (agent?: Agent, app?: string, employee?: string) => Promise<void>;
  status: (url: string, agent?: Agent) => Promise<number>;
  /** 上次调用之后，应用记下的最后一个错误，写进说明里。取走就清空，不会带到下一步 */
  thrown: () => string;
}

async function withLab(run: (setup: Setup) => Promise<void>, options: LabOptions = {}) {
  // 端点的路径每次都不一样：写死地址的代码走不通
  const endpointPrefix = `/idp/${randomBytes(4).toString('hex')}`;
  const lab = await openLab(await loadFlow(), { endpointPrefix, ...options });
  const agent = createAgent(lab.origins);
  const travel = `${lab.apps}/travel`;
  const thrown = () => {
    const recent = lab.problems.splice(0);
    return recent.length > 0 ? `应用记下的错误：${reasonOf(recent.at(-1))}` : '';
  };
  try {
    await run({
      lab,
      agent,
      travel,
      finance: `${lab.apps}/finance`,
      thrown,
      async login(who = agent, app = travel, employee?: string) {
        const { result } = await signIn(who, `${app}/login`, lab.idp, employee);
        check(result.status, 302, '走完登录，应用的回调应该跳回页面', thrown());
      },
      status: async (url, who = agent) => (await who.request(url)).status,
    });
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    throw new CheckFailure(
      `登录流程没有走完\n期望：入口、身份方、回调依次应答\n实际：${notes(reasonOf(error), thrown())}`,
    );
  } finally {
    await lab.close();
  }
}

/** 走到「身份方确认完、准备跳回应用」这一步，返回还没被访问过的回调地址 */
async function pendingCallback({ lab, agent, travel, thrown }: Setup) {
  const start = await agent.request(`${travel}/login`);
  check(start.status, 302, '打开登录入口应该跳到身份方', thrown());
  const auth = await agent.request(next(start));
  check(auth.status, 401, '身份方应该接受授权请求，并要求确认身份');
  return next(await agent.request(`${lab.idp}/idp/confirm`, { method: 'POST' }));
}

test('登录请求带独立的 state、nonce 和 S256 挑战值，只用登记的客户端和回调地址', async () => {
  const flow = await loadFlow();
  const client: Client = {
    issuer: 'https://idp.example.com',
    id: 'another-client',
    secret: 'never-in-the-url',
    callback: 'https://app.example.com/team/callback',
    jwksCooldown: 0,
    now: Date.now,
    provider: {
      authorizationEndpoint: 'https://idp.example.com/authorize?tenant=acme',
      tokenEndpoint: 'https://idp.example.com/token',
      keys: () => Promise.reject(new Error('发起登录时用不到公钥')),
    },
  };
  let first: ReturnType<LessonFlow['begin']>;
  let second: ReturnType<LessonFlow['begin']>;
  try {
    first = flow.begin(client);
    second = flow.begin(client);
  } catch (error) {
    throw new CheckFailure(
      `调用 begin 时出错\n期望：返回 { attempt, url }\n实际：${reasonOf(error)}`,
    );
  }
  const url = new URL(first.url);
  const params = url.searchParams;
  check(url.origin + url.pathname, 'https://idp.example.com/authorize', '跳转到身份方的授权端点');
  check(
    params.get('tenant'),
    'acme',
    '授权端点自带的查询参数要保留',
    '往 url.searchParams 里加，不要整个换掉 url.search',
  );
  check(params.get('client_id'), client.id, 'client_id 用登记的客户端 ID');
  check(params.get('redirect_uri'), client.callback, 'redirect_uri 用登记的回调地址');
  check(params.get('response_type'), 'code', 'response_type 申请授权码');
  check(
    (params.get('scope') ?? '').split(' ').sort(),
    ['openid', 'policy.read'],
    'scope 同时申请登录证明和读制度',
  );
  const { state, nonce, verifier } = first.attempt;
  check(params.get('code_challenge_method'), 'S256', 'code_challenge_method 写明用 SHA-256');
  check(/^[A-Za-z0-9._~-]{43,128}$/.test(verifier), true, 'verifier 是 43～128 个合法字符');
  check(
    params.get('code_challenge') === createHash('sha256').update(verifier).digest('base64url'),
    true,
    'code_challenge 等于 verifier 的 SHA-256',
  );
  check(url.href.includes(verifier), false, 'verifier 原文不能出现在跳转地址里');
  check(url.href.includes(client.secret), false, '客户端密钥不能出现在跳转地址里');
  check(params.get('state') === state && Boolean(state), true, 'state 随请求带上，服务端也留一份');
  check(params.get('nonce') === nonce && Boolean(nonce), true, 'nonce 随请求带上，服务端也留一份');
  const again = second.attempt;
  const values = [state, nonce, verifier, again.state, again.nonce, again.verifier];
  check(new Set(values).size, 6, '两次登录的 state、nonce、verifier 六个值互不相同');
});

test('端点地址都从发现文档读，签发者对不上就不用', async () => {
  await withLab(async (setup) => {
    await pendingCallback(setup);
  });
  await withLab(
    async ({ agent, travel, thrown }) => {
      const start = await agent.request(`${travel}/login`);
      check(start.status, 302, '签发者以斜杠结尾时也能找到发现文档', thrown());
    },
    { trailingSlash: true },
  );
  await withLab(
    async ({ agent, travel }) => {
      const start = await agent.request(`${travel}/login`);
      check(
        start.headers.get('location'),
        null,
        '文档里的 issuer 和配置的不一致，不能把用户带过去',
        'discover 应该抛出错误',
      );
    },
    { announcedIssuer: 'https://other-idp.example.com' },
  );
});

test('回调先检查 state、错误参数和授权码，再去换令牌', async () => {
  await withLab(async ({ login, lab }) => {
    await login();
    check(lab.metrics.exchanges, 1, '正常的回调换一次令牌');
  });
  const broken: Record<string, (params: URLSearchParams, setup: Setup) => void> = {
    '没有 state': (params) => params.delete('state'),
    'state 不一致': (params) => params.set('state', 'someone-else'),
    'state 出现两次': (params) => params.append('state', 'someone-else'),
    '用户点了拒绝，只带 error': (params) => {
      params.delete('code');
      params.set('error', 'access_denied');
    },
    '带着 error 又带着授权码': (params) => params.set('error', 'access_denied'),
    授权码出现两次: (params) => params.append('code', 'someone-else'),
    登录发起后过了两分钟: (_params, { lab }) => lab.advance(121_000),
  };
  for (const [detail, change] of Object.entries(broken)) {
    await withLab(async (setup) => {
      const callback = await pendingCallback(setup);
      change(callback.searchParams, setup);
      const rejected = await setup.status(callback.href);
      check(rejected, 400, `回调应该被拒绝（${detail}）`, setup.thrown());
      check(setup.lab.metrics.exchanges, 0, `被拒的回调不该去换令牌（${detail}）`);
      check(await setup.status(`${setup.travel}/me`), 401, `被拒之后没有登录（${detail}）`);
    });
  }
});

test('回调绑定发起登录的浏览器且只处理一次', async () => {
  await withLab(async (setup) => {
    const { lab, agent, status, thrown } = setup;
    const callback = await pendingCallback(setup);
    const another = createAgent(lab.origins);
    check(await status(callback.href, another), 400, '别的浏览器打开这个回调链接', thrown());
    check(lab.metrics.exchanges, 0, '没有对应的登录记录时不该去换令牌');
    check(await status(callback.href, agent), 302, '发起登录的浏览器完成回调', thrown());
    check(await status(callback.href, agent), 400, '同一个回调再打开一次');
    check(lab.metrics.exchanges, 1, '一次登录只换一次令牌');
  });
});

test('换令牌时用客户端密钥证明自己是登记的应用，密钥里有特殊字符也行', async () => {
  await withLab(async ({ lab, login }) => {
    await login();
    check(lab.metrics.rejectedClients, 0, '身份方认得这个应用');
  });
  await withLab(
    async ({ lab, agent, travel, thrown }) => {
      const { result } = await signIn(agent, `${travel}/login`, lab.idp);
      check(
        [result.status, lab.metrics.rejectedClients],
        [302, 0],
        '密钥里有加号、百分号、冒号和空格时登录',
        notes(thrown(), '用 Basic 时，编号和密钥要先各自做表单编码再拼'),
      );
    },
    { secret: 'p+q%3A:r/s =&t' },
  );
});

test('应用核验 ID Token 后才建立登录会话', async () => {
  const reject = (detail: string, options: LabOptions) =>
    withLab(async ({ lab, agent, travel, status, thrown }) => {
      const { result } = await signIn(agent, `${travel}/login`, lab.idp);
      check(result.status, 400, `登录证明不合格，回调应该被拒绝（${detail}）`, thrown());
      check(await status(`${travel}/me`), 401, `被拒之后没有登录（${detail}）`);
    }, options);
  const claims = (change: (claims: JWTPayload) => JWTPayload): LabOptions => ({
    idTokenClaims: change,
  });
  const without = (name: string) =>
    claims((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== name)));

  await withLab(async ({ login, lab, agent, travel }) => {
    await login();
    check(
      await (await agent.request(`${travel}/me`)).json(),
      { signedIn: true, issuer: lab.provider.issuer, subject: 'employee-demo-42' },
      '登录后记下的签发者和员工编号',
    );
  });
  const { privateKey } = await generateKeyPair('ES256');
  await reject('签名用的是别人的私钥', { idTokenSigningKey: privateKey });
  await reject(
    '签发者不是配置的那个',
    claims((all) => ({ ...all, iss: 'https://other-idp.example.com' })),
  );
  await reject(
    '发给另一个应用的',
    claims((all) => ({ ...all, aud: 'finance' })),
  );
  await reject(
    '受众有两个，但 azp 写的是另一个应用',
    claims((all) => ({ ...all, aud: ['travel', 'finance'], azp: 'finance' })),
  );
  await reject(
    '已经过期',
    claims((all) => ({ ...all, exp: 1 })),
  );
  await reject('没写过期时间 exp', without('exp'));
  await reject('没写签发时间 iat', without('iat'));
  await reject(
    '10 分钟前签发的',
    claims((all) => ({ ...all, iat: Number(all.iat) - 600 })),
  );
  await reject(
    'nonce 不是这次登录的',
    claims((all) => ({ ...all, nonce: 'another-login' })),
  );
  await reject(
    '主体标识是空的',
    claims((all) => ({ ...all, sub: '' })),
  );

  // 没问到不等于不合格：应用回 502 请用户稍后再试，不能回「登录被拒」
  const busy = () => json({ error: 'temporarily_unavailable' }, 503);
  const cut = () => Response.error();
  for (const [detail, fault, down] of [
    ['令牌端点返回 503', 'tokenFault', busy],
    ['公钥地址返回 503', 'keysFault', busy],
    ['令牌端点断开连接', 'tokenFault', cut],
    ['公钥地址断开连接', 'keysFault', cut],
  ] as const) {
    await withLab(async ({ lab, agent, travel, status, thrown }) => {
      const { control } = lab.provider;
      control[fault] = down;
      const { result } = await signIn(agent, `${travel}/login`, lab.idp);
      check(
        result.status,
        502,
        `登录时身份方暂时不可用（${detail}）`,
        notes(thrown(), '没问到就抛出，只有明确不合格才返回 null'),
      );
      check(await status(`${travel}/me`), 401, `没问到时没有登录（${detail}）`);
      control[fault] = undefined;
      const again = await signIn(agent, `${travel}/login`, lab.idp);
      check(again.result.status, 302, `恢复之后重新登录（${detail}）`, thrown());
    });
  }
});

test('合规的身份方换一种写法返回，照样能登录', async () => {
  const variants: Record<string, LabOptions> = {
    'token_type 写成小写的 bearer': {
      tokenResponse: (body) => ({ ...body, token_type: 'bearer' }),
    },
    受众是只有一项的数组: { idTokenClaims: (all) => ({ ...all, aud: ['travel'] }) },
    '受众有两个，azp 是本应用': {
      idTokenClaims: (all) => ({ ...all, aud: ['travel', 'policy-api'], azp: 'travel' }),
    },
    '身份方的时钟快 30 秒': {
      idTokenClaims: (all) => ({ ...all, iat: Number(all.iat) + 30, exp: Number(all.exp) + 30 }),
    },
    首次登录不给刷新令牌: {
      tokenResponse: (body) => ({ ...body, refresh_token: undefined }),
    },
  };
  for (const [detail, options] of Object.entries(variants)) {
    await withLab(async ({ lab, agent, travel, status, thrown }) => {
      const { result } = await signIn(agent, `${travel}/login`, lab.idp);
      check(result.status, 302, `标准允许的写法，应该登录成功（${detail}）`, thrown());
      check(await status(`${travel}/me`), 200, `登录后能看到自己（${detail}）`);
      check(await status(`${travel}/policy`), 200, `登录后能读制度（${detail}）`, thrown());
    }, options);
  }
});

test('身份方换了签名密钥，登录不中断', async () => {
  await withLab(async ({ lab, login, travel, status, thrown }) => {
    await login();
    const { control } = lab.provider;
    control.signWith(await control.publishNextKey());
    const second = createAgent(lab.origins);
    const { result } = await signIn(second, `${travel}/login`, lab.idp);
    check(
      result.status,
      302,
      '身份方公布了新公钥并开始用它签名，这时登录',
      notes(thrown(), '遇到没见过的 kid 要重新取公钥，间隔用 config.jwksCooldown'),
    );
    control.unpublish('key-1');
    const third = createAgent(lab.origins);
    await login(third);
    check(await status(`${travel}/me`, third), 200, '旧公钥撤下之后登录');
  });
});

test('两个应用复用身份方会话并各自建立应用会话', async () => {
  await withLab(async ({ lab, agent, travel, finance, status, thrown }) => {
    const first = await signIn(agent, `${travel}/login`, lab.idp);
    check([first.prompted, first.result.status], [true, 302], '第一次登录差旅', thrown());
    check(await status(`${finance}/me`), 401, '只登录了差旅，财务还没有会话');
    const second = await signIn(agent, `${finance}/login`, lab.idp);
    check(
      [second.prompted, second.result.status],
      [false, 302],
      '接着登录财务，不用再确认身份',
      thrown(),
    );
    check(
      [await status(`${travel}/me`), await status(`${finance}/me`)],
      [200, 200],
      '两个应用各有自己的会话',
    );
    check(lab.metrics.exchanges, 2, '两个应用各换一次令牌');
  });
});

test('访问令牌过期后刷新：给了新的刷新令牌就存新的，没给就沿用旧的', async () => {
  await withLab(async ({ lab, login, travel, status, thrown }) => {
    const policy = `${travel}/policy`;
    await login();
    lab.advance(1);
    check(await status(policy), 200, '访问令牌没过期时读制度', thrown());
    check(
      lab.metrics.refreshes,
      0,
      '没过期就不该刷新',
      '检查 expires_in 的单位：它是秒，client.now() 是毫秒',
    );
    lab.advance(30_000);
    const both = await Promise.all([status(policy), status(policy)]);
    check(both, [200, 200], '过期后同时来两个请求', thrown());
    check(lab.metrics.refreshes, 1, '过期后的两个请求共用一次刷新');
    check([await status(policy), await status(policy)], [200, 200], '刷新之后接着读', thrown());
    check(
      lab.metrics.refreshes,
      1,
      '新的访问令牌还没过期，不该再刷新',
      '刷新成功后，到期时间也要换成新的',
    );
    lab.advance(31_000);
    check(await status(policy), 200, '第二次过期后再读制度', thrown());
    check(lab.metrics.refreshes, 2, '第二次刷新用的是上次换到的新刷新令牌');
    lab.advance(601_000);
    check(await status(policy), 401, '应用会话到期后不再自动刷新');
  });
  await withLab(
    async ({ lab, login, travel, status, thrown }) => {
      await login();
      for (const round of ['第一次', '第二次']) {
        lab.advance(31_000);
        const code = await status(`${travel}/policy`);
        check(code, 200, `身份方刷新时不给新的刷新令牌，${round}过期后读制度`, thrown());
      }
    },
    { rotateRefreshTokens: false },
  );
  await withLab(
    async ({ lab, login, travel, status, thrown }) => {
      await login();
      check(await status(`${travel}/policy`), 200, '响应里没写 expires_in 时读制度', thrown());
      check(lab.metrics.refreshes, 0, '没写 expires_in 时按一个保守的时长算，不是每次都刷新');
      lab.advance(590_000);
      check(
        await status(`${travel}/policy`),
        200,
        '响应里没写 expires_in，过了近 10 分钟再读制度',
        notes(thrown(), '不能当它一直有效，访问令牌早就过期了'),
      );
    },
    { tokenResponse: (body) => ({ ...body, expires_in: undefined }) },
  );
  await withLab(
    async ({ lab, login, travel, status, thrown }) => {
      await login();
      lab.advance(31_000);
      check(await status(`${travel}/policy`), 401, '没有刷新令牌，访问令牌过期后', thrown());
      check(
        await status(`${travel}/me`),
        401,
        '没有刷新令牌，访问令牌过期后要重新登录',
        '这时 renew 返回 null，不要把过期的会话还回去',
      );
    },
    { tokenResponse: (body) => ({ ...body, refresh_token: undefined }) },
  );
});

test('身份方暂时不可用时会话还在，明确拒绝刷新时才结束会话', async () => {
  const faults: Record<string, () => Response> = {
    'HTTP 503': () => json({ error: 'temporarily_unavailable' }, 503),
    'HTTP 429': () => json({ error: 'slow_down' }, 429),
    '网关返回的 HTML 错误页': () => new Response('<h1>Bad Gateway</h1>', { status: 502 }),
    'HTTP 401 invalid_client': () => json({ error: 'invalid_client' }, 401),
    'HTTP 400 invalid_client': () => json({ error: 'invalid_client' }, 400),
    连接断开: () => Response.error(),
  };
  await withLab(async ({ lab, login, travel, status, thrown }) => {
    const { control } = lab.provider;
    await login();
    for (const [detail, fault] of Object.entries(faults)) {
      lab.advance(31_000);
      control.tokenFault = fault;
      check(
        await status(`${travel}/policy`),
        502,
        `刷新时令牌端点出错（${detail}）`,
        notes(thrown(), '没问到就抛出，只有明确不合格才返回 null'),
      );
      check(
        await status(`${travel}/me`),
        200,
        `令牌端点出错不等于用户登出（${detail}）`,
        '只有 400 加 invalid_grant 才返回 null，别的都抛出',
      );
      control.tokenFault = undefined;
      check(await status(`${travel}/policy`), 200, `恢复之后接着读制度（${detail}）`, thrown());
    }
    lab.advance(31_000);
    control.tokenFault = () => json({ error: 'invalid_grant' }, 400);
    check(await status(`${travel}/policy`), 401, '身份方明确说刷新令牌无效', thrown());
    control.tokenFault = undefined;
    check(await status(`${travel}/me`), 401, '刷新令牌无效之后，要重新登录');
  });
});

test('应用登出撤销本应用的刷新令牌，不影响别的应用', async () => {
  await withLab(async ({ lab, agent, login, travel, finance, status, thrown }) => {
    await login();
    await login(agent, finance);
    const out = await agent.request(`${travel}/logout`, { method: 'POST' });
    check(
      [out.status, lab.metrics.revocations],
      [200, 1],
      '登出差旅时向身份方撤销刷新令牌',
      thrown(),
    );
    check(await status(`${travel}/me`), 401, '差旅会话已经结束');
    check(await status(`${finance}/me`), 200, '财务会话还在');
    lab.advance(31_000);
    check(await status(`${finance}/policy`), 200, '财务的刷新令牌没有被一起撤销', thrown());
    const resumed = await signIn(agent, `${travel}/login`, lab.idp);
    check(
      [resumed.prompted, resumed.result.status],
      [false, 302],
      '身份方会话还在，再登差旅不用确认身份',
    );

    const faults: Record<string, () => Response> = {
      'HTTP 503': () => json({ error: 'temporarily_unavailable' }, 503),
      连接断开: () => Response.error(),
    };
    for (const [detail, fault] of Object.entries(faults)) {
      await login();
      lab.provider.control.revokeFault = fault;
      const failed = await agent.request(`${travel}/logout`, { method: 'POST' });
      check(
        [failed.status, ((await failed.json()) as { revoked?: boolean }).revoked],
        [502, false],
        `登出时撤销端点出错，要如实说没有撤销（${detail}）`,
        notes(thrown(), 'revoke 只有收到成功的响应才返回 true'),
      );
      check(await status(`${travel}/me`), 401, `没撤销成功，应用会话也要结束（${detail}）`);
    }
  });
});

test('身份方通知登出后对应的会话失效，伪造的通知不起作用', async () => {
  const notify = (travel: string, token: string) =>
    fetch(`${travel}/backchannel-logout`, {
      method: 'POST',
      body: new URLSearchParams({ logout_token: token }),
    });
  /** 每次登录的 sid，按登录的先后 */
  const sids: unknown[] = [];
  await withLab(
    async ({ lab, agent, login, travel, finance, status, thrown }) => {
      const laptop = agent;
      const phone = createAgent(lab.origins);
      const colleague = createAgent(lab.origins);
      await login(laptop);
      await login(laptop, finance);
      await login(phone);
      await login(colleague, travel, 'employee-demo-7');

      const out = await laptop.request(`${lab.idp}/idp/signout`, { method: 'POST' });
      const { notified } = (await out.json()) as { notified: Record<string, number> };
      check(notified, { travel: 200, finance: 200 }, '两个应用都接受登出通知', thrown());
      check(
        [await status(`${travel}/me`, laptop), await status(`${finance}/me`, laptop)],
        [401, 401],
        '电脑上退出后，这次登录带出来的两个会话都结束',
      );
      check(
        await status(`${travel}/me`, phone),
        200,
        '同一个人在手机上的登录是另一个 sid，不受影响',
      );

      const { logoutToken } = lab.provider;
      const tablet = createAgent(lab.origins);
      await login(tablet);
      const both = await logoutToken('travel', { sub: 'employee-demo-42', sid: sids.at(-1) });
      check((await notify(travel, both)).status, 200, '通知里同时有 sub 和 sid', thrown());
      check(
        [await status(`${travel}/me`, tablet), await status(`${travel}/me`, phone)],
        [401, 200],
        '通知里同时有 sub 和 sid，只结束平板上的这一次登录，手机不受影响',
        '两个都要返回，app.ts 会先看 sid',
      );

      const { privateKey } = await generateKeyPair('ES256');
      const who = { sub: 'employee-demo-7' };
      const forged: Record<string, string> = {
        签名用的是别人的私钥: await logoutToken('travel', who, privateKey),
        发给财务应用的通知: await logoutToken('finance', who),
        签发者是另一家身份方: await logoutToken('travel', {
          ...who,
          iss: 'https://other-idp.example.com',
        }),
        已经过期: await logoutToken('travel', { ...who, iat: 1, exp: 2 }),
        '10 分钟前签发的': await logoutToken('travel', {
          ...who,
          iat: Math.floor(lab.now() / 1000) - 600,
        }),
        '没写签发时间 iat': await logoutToken('travel', { ...who, iat: undefined }),
        '没写通知编号 jti': await logoutToken('travel', { ...who, jti: undefined }),
        '拿登录用的 ID Token 冒充': await logoutToken('travel', {
          ...who,
          events: undefined,
          nonce: 'from-login',
        }),
        '带着 nonce': await logoutToken('travel', { ...who, nonce: 'from-login' }),
        事件不是登出: await logoutToken('travel', { ...who, events: { other: {} } }),
        没写是谁: await logoutToken('travel', {}),
        '不是 JWT': 'logout-please',
      };
      for (const [detail, token] of Object.entries(forged)) {
        const response = await notify(travel, token);
        check(response.status, 400, `不合格的登出通知应该被拒绝（${detail}）`, thrown());
        check(await status(`${travel}/me`, colleague), 200, `同事的会话还在（${detail}）`);
      }

      await lab.provider.disable('employee-demo-42');
      check(
        await status(`${travel}/me`, phone),
        401,
        '停用员工时通知里只有 sub，他的会话全部结束',
        thrown(),
      );
      check(await status(`${travel}/me`, colleague), 200, '没被停用的同事不受影响');
    },
    {
      backchannel: true,
      idTokenClaims: (all) => {
        sids.push(all['sid']);
        return all;
      },
    },
  );
  await withLab(
    async ({ lab, agent, login, travel, status, thrown }) => {
      const colleague = createAgent(lab.origins);
      const employee = `employee-${randomBytes(4).toString('hex')}`;
      await login(agent, travel, employee);
      await login(colleague, travel, 'employee-demo-7');
      const token = await lab.provider.logoutToken('travel', { sub: employee, sid: 'laptop' });
      const response = await notify(travel, token);
      check(
        { 通知的应答: response.status, 再访问差旅: await status(`${travel}/me`) },
        { 通知的应答: 200, 再访问差旅: 401 },
        '身份方的 ID Token 里没有 sid，登出通知里同时有 sub 和 sid，这个人的会话应该结束',
        notes(thrown(), 'sub 和 sid 都要返回：会话没记 sid，app.ts 要靠 sub 才知道是谁的'),
      );
      check(await status(`${travel}/me`, colleague), 200, '通知里写的不是同事，同事的会话还在');
    },
    { backchannel: true, idTokenClaims: (all) => ({ ...all, sid: undefined }) },
  );
  const faults: Record<string, () => Response> = {
    'HTTP 503': () => json({ error: 'temporarily_unavailable' }, 503),
    连接断开: () => Response.error(),
  };
  for (const [detail, fault] of Object.entries(faults)) {
    await withLab(async ({ lab, travel, thrown }) => {
      lab.provider.control.keysFault = fault;
      const token = await lab.provider.logoutToken('travel', { sub: 'employee-demo-42' });
      check(
        (await notify(travel, token)).status,
        502,
        `取不到公钥时收到登出通知，不能说通知是假的（${detail}）`,
        notes(thrown(), '没问到就抛出，只有明确不合格才返回 null'),
      );
    });
  }
});
