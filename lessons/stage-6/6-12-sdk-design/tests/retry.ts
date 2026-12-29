import type { Fault, ServiceOptions, ServiceRequest } from '../service/server.ts';
import {
  describe,
  equal,
  fail,
  failure,
  requirement,
  SdkError,
  within,
  withService,
} from './support.ts';

const KEY = { kbId: 'travel', docId: 'expense-policy', version: 1 };
const QUESTION = { kbId: 'travel', question: '过夜能报多少？' };

function gap(requests: ServiceRequest[], index: number): number {
  return Math.round((requests[index]?.at ?? 0) - (requests[index - 1]?.at ?? 0));
}

requirement('读取遇到 429、503 和断线会重试，按 Retry-After 等；等不起就直接报错', async () => {
  const temporary: Fault[] = [{ status: 503 }, 'drop'];
  await withService({ fault: ({ index }) => temporary[index - 1] }, async (client, service) => {
    const { version } = await within('先 503，再断线，第 3 次正常', client.document(KEY));
    equal([version, service.requests.length], [1, 3], '读到的版本和一共发出的请求数');
    const ids = service.requests.map(({ headers }) => headers['x-request-id']);
    equal(new Set(ids).size, 1, '同一次调用的几次尝试用了几个 X-Request-Id');
  });

  await withService(
    { fault: ({ index }) => (index === 1 ? { status: 429, retryAfter: '1' } : undefined) },
    async (client, { requests }) => {
      await within('429，Retry-After 是 1 秒', client.document(KEY));
      const waited = gap(requests, 1);
      if (waited < 990)
        fail('429，Retry-After 是 1 秒，再试之前等了多久', '至少 1 秒', `${waited} 毫秒`);
    },
  );

  await withService(
    { fault: () => ({ status: 429, retryAfter: '60' }) },
    async (_client, { requests }, connect) => {
      const start = performance.now();
      const client = connect({ timeoutMs: 1500 });
      const error = await failure(
        '要等 60 秒，时限只有 1.5 秒',
        () => client.document(KEY),
        'http',
      );
      equal([error.status, error.retryAfterMs], [429, 60_000], '错误的 status 和 retryAfterMs');
      const spent = Math.round(performance.now() - start);
      if (spent > 1000)
        fail('要等 60 秒，时限只有 1.5 秒', '马上报错，不白等', `${spent} 毫秒后才报错`);
      equal(requests.length, 1, '等不起时发出的请求数');
    },
  );

  // 写得不合规的不能拿去猜：当成过去的时刻，算出来就是马上重试
  for (const retryAfter of ['-5', '10, 20']) {
    await withService({ fault: () => ({ status: 503, retryAfter }) }, async (_, __, connect) => {
      const client = connect({ maxRetries: 0 });
      const what = `503，Retry-After 写成不合规的 '${retryAfter}'`;
      const error = await failure(what, () => client.document(KEY), 'http');
      equal(error.retryAfterMs, undefined, `${what}，当成没给，错误的 retryAfterMs`);
    });
  }

  // 时限管整次调用，请求和等待都从里面扣：第 2 次的响应第 2 秒才来，等到了就是没有管住。
  // 只看结果，不量用时：两边的计时器在同一个进程里，机器再忙，也是 1.7 秒的先到
  await withService(
    { fault: ({ index }) => ({ status: index === 1 ? 503 : 200, retryAfter: '1', delayMs: 500 }) },
    async (_client, { requests }, connect) => {
      const what = '第 1 次过 0.5 秒回 503，要求等 1 秒，第 2 次再过 0.5 秒才回应，时限 1.7 秒';
      const call = connect({ timeoutMs: 1700 }).document(KEY);
      const outcome = await within(
        what,
        call.catch((error: unknown) => error),
        8000,
      );
      if (outcome instanceof SdkError && ['timeout', 'http'].includes(outcome.code)) return;
      fail(
        what,
        '请求和等待都算在同一个时限里，1.7 秒时停下，抛出 code 为 timeout 的 SdkError',
        `没有按时停下，一共发了 ${requests.length} 次请求，得到 ${describe(outcome)}`,
      );
    },
  );

  // 16 个客户端同时失败，不能在同一刻一起回来
  const seen = new Set<string>();
  await withService(
    {
      fault: ({ path }) => {
        if (seen.has(path)) return undefined;
        seen.add(path);
        return { status: 503 };
      },
    },
    async (client, { requests }) => {
      const versions = Array.from({ length: 16 }, (_, index) => 100 + index);
      const calls = versions.map((version) => client.document({ ...KEY, version }).catch(() => {}));
      await within('16 次读取同时失败后重试', Promise.all(calls));
      const waits = versions
        .map((version) => requests.filter(({ path }) => path.endsWith(`/${version}`)))
        .map(([first, second]) => Math.round((second?.at ?? 0) - (first?.at ?? 0)))
        .sort((a, b) => a - b);
      // 退避有随机成分，单次可能很短，所以看中间的那个
      if ((waits[8] ?? 0) < 20) {
        fail('16 次读取同时失败，重试前各等了多久', '等一等再试', `${waits.join('、')} 毫秒`);
      }
      // 掐头去尾看中间一半，不受个别请求快慢的影响
      if ((waits[11] ?? 0) - (waits[4] ?? 0) < 5) {
        fail(
          '16 次读取同时失败，重试前各等了多久',
          '等待时间里有随机的成分，把大家错开',
          `${waits.join('、')} 毫秒`,
        );
      }
    },
  );

  // 第 3 个请求起要求等 10 秒，300 毫秒时取消一定落在等待期间，不管自己的退避有多长；
  // 取消后要等完才停下的，4 秒内没有结果
  const always: ServiceOptions['fault'] = ({ index }) => ({
    status: 503,
    retryAfter: index > 2 ? '10' : '0',
  });
  await withService({ fault: always }, async (_client, { requests }, connect) => {
    const client = connect({ maxRetries: 1 });
    await failure('一直 503，maxRetries 是 1', () => client.document(KEY), 'http');
    equal(requests.length, 2, '一直 503，maxRetries 是 1，一共发出的请求数');
    const count = requests.length;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    const call = () => client.document(KEY, { signal: controller.signal });
    await failure('等着重试的时候取消', call, 'cancelled');
    equal(requests.length, count + 1, '等着重试的时候取消，之后发出的请求数');
  });

  await withService({}, async (client, { requests }) => {
    await failure('读不存在的版本', () => client.document({ ...KEY, version: 99 }), 'http');
    equal(requests.length, 1, '404 不用重试，发出的请求数');
  });
});

requirement('提问不自动重试：503、429、断线都只发一次', () => {
  const cases = [
    ['服务端回 503', { status: 503 }, 'http'],
    ['服务端回 429，Retry-After 是 0', { status: 429, retryAfter: '0' }, 'http'],
    ['服务端回 429，Retry-After 是 7 秒', { status: 429, retryAfter: '7' }, 'http'],
    ['收下请求后断线', 'drop', 'network'],
  ] as const;
  let fault: Fault | undefined;
  return withService(
    { fault: ({ index }) => (index === 1 ? fault : undefined) },
    async (client, { requests }) => {
      for (const [what, next, code] of cases) {
        fault = next;
        requests.length = 0;
        const call = client.ask(QUESTION);
        await within(
          `提问，${what}`,
          call.catch(() => {}),
        );
        if (requests.length !== 1) {
          fail(
            `提问，${what}`,
            '只发 1 次请求，把错误交给调用方',
            `发了 ${requests.length} 次，每一次都可能重复计费`,
          );
        }
        const error = await failure(`提问，${what}`, () => call, code);
        if (next !== 'drop' && next.status === 429) {
          equal(error.retryAfterMs, Number(next.retryAfter) * 1000, `${what}，错误的 retryAfterMs`);
        }
      }
    },
  );
});

requirement('documents() 逐条列完所有页，中途 break 后不再请求下一页', () =>
  withService({}, async (client, { requests }) => {
    const all: string[] = [];
    const listAll = async () => {
      for await (const { kbId, docId, version } of client.documents('travel')) {
        all.push(`${kbId}/${docId}@${version}`);
        if (all.length > 50) fail('一直在翻页', '7 份文档', '已经给出了 50 条以上');
      }
    };
    await within('列出全部文档', listAll());
    equal(
      all,
      [
        'travel/expense-policy@2',
        'travel/flight-policy@3',
        'travel/train-policy@1',
        'travel/taxi-policy@2',
        'travel/meal-policy@4',
        'travel/visa-guide@1',
        'travel/invoice-guide@2',
      ],
      '列出的文档',
    );
    equal(requests.length, 3, '7 份文档、每页 3 份，请求的页数');

    const takeTwo = async () => {
      let count = 0;
      for await (const item of client.documents('travel')) {
        void item;
        count += 1;
        if (count === 2) break;
      }
    };
    await within('拿到 2 条就 break', takeTwo());
    equal(requests.length, 4, '拿到 2 条就 break，又请求的页数加上之前的 3 页');
    const iterable = client.documents('..');
    await failure(
      '知识库编号不合法',
      () => iterable[Symbol.asyncIterator]().next(),
      'invalid_input',
    );
  }),
);
