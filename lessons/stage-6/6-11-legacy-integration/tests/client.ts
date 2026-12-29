import { inspect } from 'node:util';
import { LEGACY_ACCOUNT, startLegacy, type Fault } from '../legacy/server.ts';
import { legacyRows } from '../legacy/data.ts';
import {
  busiestSecond,
  describeRequests,
  equal,
  expectCode,
  fail,
  fakeClock,
  loadClient,
  outcomeOf,
  requirement,
  within,
  withFetchTimes,
  withLegacy,
} from './support.ts';

const rows = legacyRows();
const pageOf = (page: number) => ({
  total: rows.length,
  lines: rows.slice((page - 1) * 50, page * 50),
});

requirement('任意一秒内最多发出 2 次请求，登录和重试也算在内', async () => {
  const faults: Record<number, Fault> = { 3: 'error', 5: 'busy' };
  await withLegacy({ fault: ({ index }) => faults[index] }, async (client, legacy) => {
    for (const page of [1, 2, 3, 4]) {
      const actual = await within(`取第 ${page} 页`, client.fetchPage(page));
      equal(actual, pageOf(page), `第 ${page} 页的总行数和原始行`);
    }
    const busiest = busiestSecond(legacy.requests.map(({ at }) => at));
    if (busiest > 2) {
      fail(
        '有一秒里发出的请求太多，对方会拒绝，严重时停掉账号',
        '任意连续 1000 毫秒内最多 2 次',
        `最多的一秒有 ${busiest} 次：${describeRequests(legacy.requests)}`,
      );
    }
  });
  // 几页同时取：排队的请求一起醒来时，也要重新看还有没有名额。
  // 比的是发出的时刻；老系统这边每个请求都当成隔了一秒才到，不让它的限流插进来
  const { createLegacyClient } = await loadClient();
  const clock = fakeClock();
  let arrived = 0;
  const legacy = await startLegacy({ now: () => (arrived += 1000) });
  try {
    await withFetchTimes(clock, async (sent) => {
      const client = createLegacyClient({ origin: legacy.origin, ...LEGACY_ACCOUNT, clock });
      equal(await within('取第 1 页', client.fetchPage(1)), pageOf(1), '第 1 页');
      const pages = [1, 2, 3, 4];
      const actual = await within(
        '同时取 4 页',
        Promise.all(pages.map((page) => client.fetchPage(page))),
      );
      equal(actual, pages.map(pageOf), '同时取 4 页得到的数据');
      const busiest = busiestSecond(sent);
      if (busiest > 2) {
        fail(
          '同时取 4 页时，有一秒里发出的请求太多',
          '等完以后重新看还有没有名额，任意连续 1000 毫秒内最多 2 次',
          `最多的一秒有 ${busiest} 次，发出的时刻（毫秒）：${sent.join('、')}`,
        );
      }
    });
  } finally {
    await legacy.stop();
  }
});

requirement('挂住的请求到时放弃，500 和限流稍后重试，一直不行时报 unavailable', async () => {
  // 第 1 个请求是登录，第 2 个是取页
  for (const [at, fault, what] of [
    [1, 'hang', '第一次登录没有任何回应'],
    [1, 'error', '第一次登录得到 HTTP 500'],
    [2, 'hang', '第一次取页没有任何回应'],
    [2, 'stall', '第一次取页只收到半截正文'],
    [2, 'error', '第一次取页得到 HTTP 500'],
    [2, 'busy', '第一次取页得到 E429'],
  ] as const) {
    await withLegacy(
      { fault: ({ index }) => (index === at ? fault : undefined), timeoutMs: 300 },
      async (client) => {
        const actual = await within(`${what}，重试后要拿到这一页`, client.fetchPage(1));
        equal(actual, pageOf(1), `${what}，重试得到的数据`);
      },
    );
  }
  await withLegacy(
    { fault: ({ kind }) => (kind === 'export' ? 'error' : undefined) },
    async (client, legacy) => {
      const outcome = await outcomeOf(within('每次取页都是 HTTP 500', client.fetchPage(1)));
      expectCode(outcome, 'unavailable', '每次取页都是 HTTP 500');
      const tries = legacy.requests.filter(({ kind }) => kind === 'export').length;
      if (tries < 2 || tries > 10) {
        fail('每次取页都是 HTTP 500', '重试几次后停下（共 2～10 次）', `一共试了 ${tries} 次`);
      }
    },
  );
  // 错误会进日志，拿到会话号的人在它失效之前都可以取数
  for (const [fault, what] of [
    ['error', '每次取页都是 HTTP 500'],
    ['forbid', '每次取页都是 HTTP 403'],
    ['expire', '每次登录后马上又被要求登录'],
  ] as const) {
    await withLegacy(
      { fault: ({ kind }) => (kind === 'export' ? fault : undefined) },
      async (client, { requests }) => {
        const outcome = await outcomeOf(within(what, client.fetchPage(1)));
        if ('value' in outcome) fail(what, '抛出错误', '返回了一页数据');
        const written = inspect(outcome.error, { depth: 5 });
        if (requests.some(({ sid }) => sid && written.includes(sid))) {
          fail(`${what}，抛出的错误`, '说明和 cause 里没有会话号', '会话号写在里面');
        }
      },
    );
  }
});

requirement('会话失效时返回的 HTML 登录页不当成数据：重新登录后取回同一页', async () => {
  const faults: Record<number, Fault> = { 3: 'expire' };
  await withLegacy({ fault: ({ index }) => faults[index] }, async (client, legacy) => {
    equal(await within('取第 1 页', client.fetchPage(1)), pageOf(1), '第 1 页');
    const actual = await within('取第 2 页时会话失效', client.fetchPage(2));
    equal(actual, pageOf(2), '会话失效后重新登录，取回的第 2 页');
    const logins = legacy.requests.filter(({ kind }) => kind === 'login').length;
    equal(logins, 2, '登录次数：开始一次，会话失效后一次');
  });
  await withLegacy(
    { fault: ({ kind }) => (kind === 'export' ? 'expire' : undefined) },
    async (client, legacy) => {
      const outcome = await outcomeOf(
        within('每次登录后马上又被要求登录', client.fetchPage(1), 3000),
      );
      if ('value' in outcome) fail('每次登录后马上又被要求登录', '抛出错误', '返回了一页数据');
      const logins = legacy.requests.filter(({ kind }) => kind === 'login').length;
      if (logins > 5) fail('每次登录后马上又被要求登录', '试一两次就停下', `登录了 ${logins} 次`);
    },
  );
});

requirement('密码不对时只登录一次就停下，报 auth', async () => {
  await withLegacy({ password: 'old-password' }, async (client, legacy) => {
    const outcome = await outcomeOf(within('用错误的密码取页', client.fetchPage(1)));
    expectCode(outcome, 'auth', '老系统回了 E401，密码不对');
    equal(
      legacy.requests.map(({ kind }) => kind),
      ['login'],
      '密码不对时发出的请求：重试没有用，多试几次账号会被锁',
    );
  });
  // 307 要求把同样的正文再发给新地址，正文里是账号和密码
  await withLegacy(
    { fault: ({ index }) => (index === 1 ? 'redirect' : undefined) },
    async (client, legacy) => {
      const what = '登录得到 HTTP 307，要转到别的地址';
      const outcome = await outcomeOf(within(what, client.fetchPage(1)));
      equal(
        legacy.requests.map(({ kind }) => kind),
        ['login'],
        `${what}，收到的请求：跟过去就把账号密码又发了一遍`,
      );
      expectCode(outcome, 'auth', what);
      const written = 'error' in outcome ? inspect(outcome.error, { depth: 5 }) : '';
      if (Object.values(LEGACY_ACCOUNT).some((secret) => written.includes(secret))) {
        fail(`${what}，抛出的错误`, '说明和 cause 里没有账号和密码', '账号或密码写在里面');
      }
    },
  );
});
