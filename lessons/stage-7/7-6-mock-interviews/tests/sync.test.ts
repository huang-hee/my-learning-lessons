import { afterEach, test } from 'vitest';
import { Portal, type Row } from '../solution/src/portal.ts';
import type * as SyncModule from '../solution/src/sync.ts';
import { describe, equal, fail, load, MemoryStore } from './support.ts';

const { syncTickets } = await load<typeof SyncModule>('sync.ts');

const portals: Portal[] = [];
afterEach(async () => {
  await Promise.all(portals.splice(0).map((portal) => portal.stop()));
});

const row = (no: number, amount = '650'): Row => ({ no, amount, status: '待核对' });
const rowsFrom = (from: number, count: number): Row[] =>
  Array.from({ length: count }, (_, index) => row(from + index));

/** 这一次同步里登录了几次。每次同步各算各的，只防无休止地换令牌。 */
let attempts = 0;

/** 起一个老系统。 */
async function open(rows: Row[]): Promise<{
  portal: Portal;
  source: SyncModule.Source;
}> {
  const portal = new Portal(rows);
  portals.push(portal);
  const url = await portal.start();
  const login = (): Promise<string> => {
    attempts += 1;
    if (attempts > 10) return Promise.reject(new Error('判题停下：一次同步里登录了 10 次还没有完'));
    return portal.login();
  };
  return { portal, source: { url, login } };
}

/** 一次同步最多等多久。要小于 Vitest 每条用例的 5 秒，不然轮不到这里说明原因。 */
const LIMIT_MS = 3000;
/** 数据库一直断开时等得久一些：歇几秒再试，几次不行才抛出错误，也是对的。 */
const RETRY_LIMIT_MS = 10_000;

/** 跑一次同步，返回它抛出的错误。停不下来的，到时间就判不满足。 */
async function run(
  source: SyncModule.Source,
  store: MemoryStore,
  limit = LIMIT_MS,
): Promise<unknown> {
  attempts = 0;
  const portal = portals.at(-1);
  const before = portal?.requests.length ?? 0;
  const ended = syncTickets(source, store).then(
    () => ({ error: undefined }),
    (error: unknown) => ({ error: error ?? new Error('抛出了空的错误') }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
    }, limit);
  });
  const outcome = await Promise.race([ended, late]);
  clearTimeout(timer);
  if (outcome) return outcome.error;
  const seconds = limit / 1000;
  if (store.broken && store.refused > 0) {
    fail(
      `数据库一直断开（${store.broken}），等了 ${seconds} 秒，同步还没有抛出错误`,
      `写不进去就抛出错误；要重试的话，歇的时间加起来不要超过 ${seconds} 秒，还不行就抛出`,
      `写了 ${store.refused} 次，都被拒绝，没有抛出错误`,
    );
  }
  const sent = portal?.requests.slice(before) ?? [];
  fail(
    `判题等了 ${seconds} 秒，一次同步还没有结束`,
    '读到 more 是 false 的那一页就停；每读完一页，下一次从新的断点之后读；换过令牌还是登录页就报错',
    `一共发了 ${sent.length} 个请求，最近两个是 ${sent.slice(-2).join('、') || '（没有）'}`,
  );
}

/** 同步应该正常结束。 */
async function finish(what: string, source: SyncModule.Source, store: MemoryStore): Promise<void> {
  const error = await run(source, store);
  if (error !== undefined) fail(what, '同步正常结束', `同步抛出了 ${describe(error)}`);
}

const missing = (rows: readonly Row[], store: MemoryStore): number[] =>
  rows.map((item) => item.no).filter((no) => !store.tickets.has(no) && !store.rejected.has(no));

test('交付：令牌中途失效，老系统回 200 和登录页，换一次令牌接着读，一张不漏', async () => {
  const rows = rowsFrom(1001, 8);
  const { portal, source } = await open(rows);
  let replies = 0;
  portal.afterReply = () => {
    replies += 1;
    if (replies === 1) portal.expire();
  };
  const store = new MemoryStore();
  await finish('读完第一页，令牌失效了，应该换一次令牌接着读', source, store);
  equal('读完第一页令牌失效，同步结束后没有搬进来的工单', [], missing(rows, store));

  portal.add(row(1009));
  await finish('第二天多了一张 1009，再同步一次', source, store);
  equal('第二次同步后没有搬进来的工单', [], missing([...rows, row(1009)], store));
});

test('交付：换过令牌还是登录页，就报错停下，断点不越过没读到的工单', async () => {
  const rows = rowsFrom(1001, 8);
  const { portal, source } = await open(rows);
  const store = new MemoryStore();
  let replies = 0;
  portal.afterReply = () => {
    replies += 1;
    if (replies === 1) portal.expire();
  };
  const login = source.login;
  // 第一次登录给真令牌，之后客户停用了账号，换到的都没有用
  let logins = 0;
  source.login = async () => {
    const token = await login();
    logins += 1;
    if (logins > 1) portal.expire();
    return token;
  };
  const error = await run(source, store);
  if (error === undefined) {
    fail(
      '账号被停用，每次都回登录页',
      '同步抛出错误，让值班的人知道',
      '同步正常结束，看起来像没有新工单',
    );
  }
  equal('同步停下以后，断点已经越过、却没有搬进来的工单', [], store.skipped(rows));
  if (portal.requests.length > 8) {
    fail(
      '账号被停用，每次都回登录页',
      '试过一次新令牌就停',
      `一共发了 ${portal.requests.length} 个请求`,
    );
  }
});

test('交付：写库失败时同步报错，断点不越过没落库的工单，下次能补上', async () => {
  const rows = [...rowsFrom(1001, 4), row(1005, '待定'), ...rowsFrom(1006, 2)];
  const { source } = await open(rows);
  const writes = [
    ['saveTickets', '写工单'],
    ['saveRejected', '单独记下认不出金额的工单'],
  ] as const;
  for (const [broken, doing] of writes) {
    const store = new MemoryStore();
    store.broken = broken;
    const error = await run(source, store, RETRY_LIMIT_MS);
    if (store.refused > 0 && error === undefined) {
      fail(`${doing}时，数据库断开了（${broken}）`, '同步抛出错误', '同步正常结束');
    }
    equal(`${broken} 失败以后，断点已经越过、却没有落库的工单`, [], store.skipped(rows));
    store.broken = undefined;
    await finish('数据库恢复，再同步一次', source, store);
    equal('恢复以后仍然没有落库的工单', [], missing(rows, store));
  }
}, 30_000);

test('交付：带千分位和小数的金额，准确换算成分', async () => {
  const amounts: [string, number][] = [
    ['650', 65_000],
    ['1,280.50', 128_050],
    ['19.99', 1_999],
    ['12,345,678.9', 1_234_567_890],
    ['0', 0],
  ];
  const { source } = await open(amounts.map(([amount], index) => row(1001 + index, amount)));
  const store = new MemoryStore();
  await finish('五张工单，金额有带千分位的，也有带小数的', source, store);
  for (const [index, [amount, cents]] of amounts.entries()) {
    equal(`老系统里写着「${amount}」的工单`, cents, store.tickets.get(1001 + index)?.cents);
  }
});

test('交付：一张工单的金额认不出来，单独记下，其余的照常入库', async () => {
  const bad = ['待定', '', '1,28', '-'];
  const rows = [
    ...rowsFrom(1001, 2),
    ...bad.map((text, index) => row(1003 + index, text)),
    row(1007),
  ];
  const { source } = await open(rows);
  const store = new MemoryStore();
  await finish('有几张工单的金额认不出来', source, store);
  equal('正常入库的工单', [1001, 1002, 1007], [...store.tickets.keys()].sort());
  equal(
    '单独记下的工单',
    bad.map((text, index) => row(1003 + index, text)),
    [...store.rejected.values()].map((item) => item.row).sort((a, b) => a.no - b.no),
  );
  if ([...store.rejected.values()].some((item) => !item.reason)) {
    fail('单独记下的工单', '每张都写明原因', '有的没有写原因');
  }
});
