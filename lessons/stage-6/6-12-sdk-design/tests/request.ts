import { randomInt } from 'node:crypto';
import { connect as connectTo } from 'node:net';
import { inspect } from 'node:util';
import { SERVICE_TOKEN, startService, type Fault } from '../service/server.ts';
import type { RequestEvent } from '../solution/src/index.ts';
import {
  createKnowledgeClient,
  equal,
  fail,
  Failure,
  failure,
  requirement,
  SdkError,
  show,
  within,
  withService,
} from './support.ts';

const KEY = { kbId: 'travel', docId: 'expense-policy', version: 1 };
const QUESTION = { kbId: 'travel', question: ' 过夜能报多少？ ' };

/**
 * 一个没有人监听的地址。不能让系统分配一个端口再放掉：别的程序可能马上又分配到它。
 * 系统自动分配的端口默认从 32768 起（Linux）或 49152 起（macOS、Windows），所以从更小的里面挑
 */
async function unusedOrigin(): Promise<string> {
  for (;;) {
    const port = randomInt(20_000, 30_000);
    const refused = await new Promise<boolean>((resolve) => {
      const socket = connectTo({ port, host: '127.0.0.1' });
      socket.once('connect', () => {
        socket.destroy();
        resolve(false);
      });
      socket.once('error', (error: NodeJS.ErrnoException) =>
        resolve(error.code === 'ECONNREFUSED'),
      );
    });
    if (refused) return `http://127.0.0.1:${port}`;
  }
}

requirement('提问和回读各发一次带身份的请求，方法、路径和正文符合约定', () =>
  withService({}, async (client, { requests }) => {
    const result = await within('提问', client.ask(QUESTION));
    const [ask] = requests;
    if (!ask) return fail('调用 ask()', '服务端收到请求', '没有收到');
    equal(
      { method: ask.method, path: ask.path, body: JSON.parse(ask.body || 'null') as unknown },
      {
        method: 'POST',
        path: '/v1/knowledge-bases/travel/ask',
        body: { question: ' 过夜能报多少？ ' },
      },
      'ask() 发出的请求（问题原样发送）',
    );
    if (!ask.headers['content-type']?.startsWith('application/json')) {
      fail('ask() 的 Content-Type', 'application/json', show(ask.headers['content-type']));
    }
    if (result.status !== 'answered' || !result.citations[0]) {
      return fail('ask() 的返回值', '带引用的 answered', show(result));
    }

    const newest = await within('按引用回读', client.document(result.citations[0]));
    const older = await within('读第 1 版', client.document(KEY));
    equal(
      older,
      { ...KEY, title: '差旅与报销', markdown: '## 住宿标准\n\n住宿每晚最高报销 500 元。' },
      'document() 读第 1 版',
    );
    equal(newest.version, 2, '把引用直接传给 document()，读到的版本');
    equal(
      requests.slice(1).map(({ method, path }) => `${method} ${path}`),
      [2, 1].map((version) => `GET /v1/knowledge-bases/travel/documents/expense-policy/${version}`),
      'document() 发出的请求',
    );
    for (const { headers, path } of requests) {
      equal(headers.authorization, `Bearer ${SERVICE_TOKEN}`, `${path} 的 Authorization`);
      if (!/^workbench-sdk\/\d+\.\d+\.\d+/.test(headers['user-agent'] ?? '')) {
        fail(`${path} 的 User-Agent`, 'workbench-sdk/<版本号>', show(headers['user-agent']));
      }
    }
  }),
);

requirement('编号、版本或地址不合法时报 invalid_input，不发请求', () =>
  withService({}, async (client, { origin: real, requests }) => {
    const calls: Array<[what: string, call: () => Promise<unknown>]> = [
      ['知识库编号是 ..', () => client.ask({ ...QUESTION, kbId: '..' })],
      ['知识库编号带斜杠', () => client.document({ ...KEY, kbId: 'travel/../finance' })],
      ['文档编号带问号', () => client.document({ ...KEY, docId: 'a?b' })],
      ['版本是 0', () => client.document({ ...KEY, version: 0 })],
      ['版本是 1.5', () => client.document({ ...KEY, version: 1.5 })],
    ];
    for (const [what, call] of calls) await failure(what, call, 'invalid_input');
    // 只创建客户端，不调用方法：地址不对，这时就要报错
    const create = async (origin: string) => {
      createKnowledgeClient({ origin, token: SERVICE_TOKEN });
      return Promise.resolve('创建成功的客户端');
    };
    await failure('创建客户端，origin 不是地址', () => create('知识库'), 'invalid_input');
    const { host } = new URL(real);
    for (const [what, origin] of [
      ['漏写了 http://', `localhost:${host.split(':')[1]}`],
      ['是 ftp:// 的地址', `ftp://${host}`],
      ['带着账号密码', `http://kb-reader:pw-secret@${host}`],
      ['带着密码，端口也写错了', 'http://kb-reader:pw-secret@127.0.0.1:99999'],
    ] as const) {
      const error = await failure(
        `创建客户端，origin ${what}`,
        () => create(origin),
        'invalid_input',
      );
      // cause 也会打印出来，new URL 抛出的错误带着地址原文
      const printed = inspect(error, { depth: 8, showHidden: true });
      const leaked = [origin, 'pw-secret'].find((text) => printed.includes(text));
      if (leaked) {
        fail(
          `创建客户端，origin ${what}`,
          '错误里不带地址的原文，它可能有密码',
          `里面有 ${leaked}`,
        );
      }
    }
    const accepted = await create('https://kb.example.com');
    equal(accepted, '创建成功的客户端', 'origin 是 https:// 的地址');
    equal(requests.length, 0, '参数不合法时发出的请求数');
  }),
);

requirement('服务端回错误状态时报 http，带上状态码、服务端错误码和请求编号', async () => {
  const faults: Record<number, Fault> = { 2: { status: 403 }, 3: 'html' };
  await withService(
    { fault: ({ index }) => faults[index] },
    async (_client, { requests }, connect) => {
      const client = connect({ maxRetries: 0 });
      const missing = await failure(
        '读不存在的版本',
        () => client.document({ ...KEY, version: 99 }),
        'http',
      );
      equal(
        [missing.status, missing.serverCode],
        [404, 'not_found'],
        '404 的 status 和 serverCode',
      );
      const sent = String(requests[0]?.headers['x-request-id']);
      equal(missing.requestId, `srv-${sent}`, '响应头里有 X-Request-Id 时，错误里的 requestId');
      if (!/^[\w-]{8,}$/.test(sent)) fail('请求头 X-Request-Id', '一个不重复的编号', show(sent));

      const denied = await failure('服务端回 403', () => client.ask(QUESTION), 'http');
      equal(denied.status, 403, '403 的 status');
      const gateway = await failure('网关回 502 的 HTML', () => client.ask(QUESTION), 'http');
      equal([gateway.status, gateway.serverCode], [502, undefined], '502 的 status 和 serverCode');
      equal(
        gateway.requestId,
        requests[2]?.headers['x-request-id'],
        '响应头里没有编号时，错误里的 requestId（用自己发出去的）',
      );
    },
  );

  // 让调用方跳去另一个地址：不能跟过去
  const elsewhere = await startService();
  try {
    const location = `${elsewhere.origin}/v1/knowledge-bases/travel/ask`;
    await withService(
      { fault: ({ index }) => ({ status: index === 1 ? 302 : 307, location }) },
      async (_client, _service, connect) => {
        const client = connect({ maxRetries: 0 });
        for (const [status, call] of [
          [302, () => client.document(KEY)],
          [307, () => client.ask(QUESTION)],
        ] as const) {
          let outcome: unknown;
          try {
            outcome = await within<unknown>(`服务端回 ${status}`, call());
          } catch (error) {
            if (error instanceof Failure) throw error;
            outcome = error;
          }
          const [followed] = elsewhere.requests;
          if (followed) {
            fail(
              `服务端回 ${status}，要调用方跳去另一个地址`,
              '不跟着跳转走，另一个地址收不到请求',
              `另一个地址收到 ${followed.method}，正文是 ${show(followed.body)}`,
            );
          }
          if (!(outcome instanceof SdkError)) {
            fail(`服务端回 ${status}`, '抛出 SdkError', show(outcome));
          }
        }
      },
    );
  } finally {
    await elsewhere.stop();
  }
});

requirement(
  '连不上或中途断开报 network 并带上原因，内容不符合约定报 invalid_response',
  async () => {
    const faults: Fault[] = [
      'drop',
      'cut',
      { json: '不是对象' },
      { json: { doc_id: 'expense-policy', version: 2, title: '差旅与报销', markdown: '650 元' } },
      { json: { status: 'answered', answer: '650 元', reason: null, citations: [] } },
    ];
    await withService(
      { fault: ({ index }) => faults[index - 1] },
      async (_client, service, connect) => {
        const client = connect({ maxRetries: 0 });
        for (const what of ['收到响应头之前断开', '正文传到一半断开']) {
          const error = await failure(what, () => client.document(KEY), 'network');
          if (!(error.cause instanceof Error)) {
            fail(`${what}，错误的 cause`, 'fetch 抛出的原始错误', show(error.cause));
          }
        }
        await failure('响应不是对象', () => client.document(KEY), 'invalid_response');
        const wrong = await failure(
          '请求第 1 版，服务端给了第 2 版',
          () => client.document(KEY),
          'invalid_response',
        );
        if (!wrong.message.includes('version') || !wrong.requestId) {
          fail(
            'invalid_response 的错误',
            '说明里写出是哪个字段（version），并带 requestId',
            show({ message: wrong.message, requestId: wrong.requestId }),
          );
        }
        await failure('回答没有引用', () => client.ask(QUESTION), 'invalid_response');
      },
    );
    const origin = await unusedOrigin();
    const client = createKnowledgeClient({ origin, token: SERVICE_TOKEN, maxRetries: 0 });
    const refused = await failure('服务没有启动', () => client.document(KEY), 'network');
    if (!inspect(refused.cause, { depth: 5 }).includes('ECONNREFUSED')) {
      fail('服务没有启动，错误的 cause', '看得到 ECONNREFUSED', show(refused.cause));
    }
  },
);

requirement('超时报 timeout，取消报 cancelled，等响应头和读正文两个阶段都算', () => {
  const faults: Fault[] = ['hang', 'stall', 'hang', 'stall', 'hang', 'hang'];
  return withService(
    { fault: ({ index }) => faults[index - 1] },
    async (_client, { requests }, connect) => {
      const client = connect({ timeoutMs: 150 });
      for (const stage of ['一直没有响应头', '正文停在一半']) {
        await failure(`${stage}，时限 150 毫秒`, () => client.document(KEY), 'timeout');
        // 机器太忙时，请求可能还没到服务端就超时了，那时没有连接可看
        const last = requests.at(-1);
        if (!last) continue;
        const ended = await within(`${stage}，超时以后，服务端看到连接断开`, last.ended);
        equal(ended, 'disconnected', `${stage}，超时以后，服务端看到的连接`);
      }
      for (const stage of ['等响应头', '读正文']) {
        const controller = new AbortController();
        setTimeout(() => controller.abort('离开页面'), 100);
        const call = () => client.ask(QUESTION, { signal: controller.signal, timeoutMs: 3000 });
        await failure(`${stage}时取消`, call, 'cancelled');
        const ended = await within('取消以后，服务端看到连接断开', requests.at(-1)!.ended);
        equal(ended, 'disconnected', `${stage}时取消，服务端看到的连接`);
      }
      // 调用方传进来的信号自己带时限
      const signal = AbortSignal.timeout(100);
      const call = () => client.document(KEY, { signal, timeoutMs: 3000 });
      await failure('调用方传 AbortSignal.timeout(100)', call, 'timeout');
      // 传了信号，SDK 自己的时限仍然有效
      const idle = { signal: new AbortController().signal };
      await failure('传了一个不会取消的信号', () => client.document(KEY, idle), 'timeout');

      const before = requests.length;
      const aborted = { signal: AbortSignal.abort() };
      await failure('调用前就已经取消', () => client.document(KEY, aborted), 'cancelled');
      equal(requests.length, before, '调用前就已经取消，之后发出的请求数');
    },
  );
});

requirement('每次请求前重新取令牌，令牌不出现在错误和 onRequest 里', () =>
  withService({}, async (_client, { requests }, connect) => {
    const events: RequestEvent[] = [];
    const tokens = [SERVICE_TOKEN, 'expired-secret-token'];
    const client = connect({
      token: async () => {
        await Promise.resolve();
        return tokens.shift() ?? SERVICE_TOKEN;
      },
      onRequest: (event) => events.push(event),
    });
    await within('第 1 次请求', client.document(KEY));
    const denied = await failure('令牌过期', () => client.document(KEY), 'http');
    await within('令牌函数给出新令牌以后', client.document(KEY));
    equal(
      requests.map(({ headers }) => headers.authorization),
      [SERVICE_TOKEN, 'expired-secret-token', SERVICE_TOKEN].map((token) => `Bearer ${token}`),
      '三次请求带的令牌',
    );
    equal(
      events.map(({ method, attempt, error }) => [method, attempt, error?.status]),
      [
        ['GET', 1, undefined],
        ['GET', 1, 401],
        ['GET', 1, undefined],
      ],
      'onRequest 收到的事件（方法、第几次、错误状态）',
    );

    await within('提问', client.ask(QUESTION));
    const logged = show(events);
    for (const [what, text] of [
      ['问题', QUESTION.question.trim()],
      ['回答', '住宿每晚最高报销'],
    ] as const) {
      if (logged.includes(text)) {
        fail(`onRequest 的事件里有${what}的正文`, '只有方法、路径、次数、用时、编号和错误', logged);
      }
    }

    const multiline = connect({ token: 'broken-secret\ntoken' });
    const invalid = await failure('令牌中间有换行', () => multiline.document(KEY), 'invalid_input');
    for (const [what, value] of [
      ['令牌过期的错误', denied],
      ['令牌中间有换行的错误', invalid],
      ['onRequest 的事件', events],
    ] as const) {
      const text = inspect(value, { depth: 8, showHidden: true });
      const leaked = /secret|demo-travel-reader/.exec(text)?.[0];
      if (leaked) fail(`${what}里有令牌`, '打印出来看不到令牌', `里面有 ${leaked}`);
    }
  }),
);
