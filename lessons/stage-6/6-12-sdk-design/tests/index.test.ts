import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterAll, expect, test, vi } from 'vitest';
import type * as Module from '../solution/src/index.ts';

let onHeaders: ((response: Response) => void) | undefined;
const fetchFromNode = globalThis.fetch;
// 先安装观察器，再导入 SDK。模块顶层保存的 Fetch 引用也能发出真实请求。
const fetchObserver = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
  const response = await fetchFromNode(...args);
  const notify = onHeaders;
  if (notify) setImmediate(() => notify(response));
  return response;
});
afterAll(() => fetchObserver.mockRestore());

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { createKnowledgeClient, SdkError } = (await import(
  join(target, 'src', 'index.ts')
)) as typeof Module;

const token = 'demo-travel-reader';
const question = ' 过夜能报多少？ ';
const key = { kbId: 'travel', docId: 'expense-policy', version: 1 };
const document = { doc_id: key.docId, title: '差旅与报销', version: 1, markdown: '500 元' };
const newerDocument = { ...document, version: 2, markdown: '650 元' };
const documents = [document, newerDocument];
const answer = {
  status: 'answered',
  answer: '住宿每晚最高报销 650 元。',
  reason: null,
  citations: [
    {
      doc_id: key.docId,
      title: document.title,
      version: 2,
      section: '住宿标准',
      start: 3,
      end: 8,
      quote: '650 元',
    },
  ],
};

function fail(hint: string, expected: string, actual: unknown): never {
  const detail = inspect(actual, {
    breakLength: Infinity,
    compact: true,
    customInspect: false,
    getters: false,
    maxArrayLength: 10,
    maxStringLength: 160,
    depth: 3,
  });
  throw new Error(`${hint}\n期望：${expected}\n实际：${detail}`);
}

function checkEqual(actual: unknown, expected: unknown, hint: string, description: string): void {
  try {
    expect(actual).toEqual(expected);
  } catch {
    fail(hint, description, actual);
  }
}

function checkShape(actual: unknown, expected: object, hint: string, description: string): void {
  try {
    expect(actual).toMatchObject(expected);
  } catch {
    fail(hint, description, actual);
  }
}

async function withinServer(
  handle: RequestListener,
  exercise: (origin: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handle);
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      fail('教学服务启动失败', '取得本机回环端口', address);
    }
    await exercise(`http://127.0.0.1:${address.port}`);
  } finally {
    onHeaders = undefined;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

async function body(request: IncomingMessage): Promise<string> {
  request.setEncoding('utf8');
  let received = '';
  for await (const chunk of request) if (typeof chunk === 'string') received += chunk;
  return received;
}

async function observe(action: () => Promise<unknown>): Promise<unknown> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof SdkError)
      return { code: error.code, status: error.status, serverCode: error.serverCode };
    console.error('SDK 抛出的原始异常', error);
    return 'SDK 抛出了未转换成 SdkError 的异常';
  }
}

function observeHeaders(origin: string): Promise<void> {
  const ready = Promise.withResolvers<void>();
  onHeaders = (response) => {
    if (new URL(response.url).origin === origin) ready.resolve();
  };
  return ready.promise;
}

function writePartialJson(response: ServerResponse): void {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.write('{');
}

async function waitFor<T>(task: Promise<T>, hint: string, expected: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${hint}\n期望：${expected}\n实际：等待超时`));
    }, 2000);
  });
  try {
    return await Promise.race([task, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function waitForPending(
  ready: Promise<void>,
  result: Promise<unknown>,
  hint: string,
  phase: string,
): Promise<void> {
  const milestone = await waitFor(
    Promise.race([ready.then(() => ({ ready: true })), result.then((actual) => ({ actual }))]),
    hint,
    phase,
  );
  if ('actual' in milestone) fail(hint, phase, milestone.actual);
}

test('提问发送带身份的 POST 和 question，并给引用补上知识库', async () => {
  let wire: unknown = null;
  await withinServer(
    (request, response) => {
      void body(request)
        .then((received) => {
          wire = {
            path: request.url,
            method: request.method,
            authorization: request.headers.authorization,
            contentType: request.headers['content-type'],
            body: JSON.parse(received) as unknown,
          };
          response.end(JSON.stringify(answer));
        })
        .catch(() => response.writeHead(400).end());
    },
    async (origin) => {
      const actual = await observe(() =>
        createKnowledgeClient({ origin, token }).ask({ kbId: key.kbId, question }),
      );
      checkEqual(
        wire,
        {
          path: '/v1/knowledge-bases/travel/ask',
          method: 'POST',
          authorization: `Bearer ${token}`,
          contentType: expect.stringMatching(/^application\/json(?:\s*;|$)/i) as unknown,
          body: { question },
        },
        '检查 ask 的请求路径、方法、身份和 JSON 正文',
        '向差旅库的 /v1 提问路由发带 Bearer 身份的 POST，JSON 只含原始 question',
      );
      checkShape(
        actual,
        {
          status: 'answered',
          answer: answer.answer,
          citations: [{ kbId: 'travel', docId: 'expense-policy', version: 2, quote: '650 元' }],
        },
        '把 ask 请求的库标识补进解码后的引用',
        '返回回答与带库标识、文档、版号和引文的第 2 版引用',
      );
    },
  );
});

test('回读以库、文档和指定版本发 GET，并返回同版原文', async () => {
  const wire: unknown[] = [];
  await withinServer(
    (request, response) => {
      wire.push([request.method, request.url, request.headers.authorization]);
      const version = request.url?.split('/').at(-1);
      const selected = documents.find((item) => String(item.version) === version);
      if (!selected) {
        response.writeHead(404).end('{"error":"not_found"}');
        return;
      }
      response.end(JSON.stringify(selected));
    },
    async (origin) => {
      const client = createKnowledgeClient({ origin, token });
      for (const source of documents) {
        const version = source.version;
        const actual = await observe(() => client.document({ ...key, version }));
        checkEqual(
          wire.splice(0),
          [
            [
              'GET',
              `/v1/knowledge-bases/travel/documents/expense-policy/${version}`,
              `Bearer ${token}`,
            ],
          ],
          '检查 document 路径中的知识库、文档和调用者传入的版号',
          `向第 ${version} 版的路径发送一次带 Bearer 身份的 GET`,
        );
        checkEqual(
          actual,
          { ...key, version, title: source.title, markdown: source.markdown },
          '检查 document 解码后的文档版号和正文',
          `返回差旅库同一文档的第 ${version} 版，正文为「${source.markdown}」`,
        );
      }
    },
  );
});

test('非法路径标识或文档版本在发请求前报 invalid_input', async () => {
  const paths: (string | undefined)[] = [];
  const longestId = 'a'.repeat(64);
  await withinServer(
    (request, response) => {
      paths.push(request.url);
      response.end(JSON.stringify({ ...document, doc_id: longestId }));
    },
    async (origin) => {
      const client = createKnowledgeClient({ origin, token });
      const checked = [
        { input: '点段库标识', run: () => client.ask({ kbId: '..', question }) },
        { input: '含斜杠的文档标识', run: () => client.document({ ...key, docId: 'a/b' }) },
        { input: '含大写字母的库标识', run: () => client.ask({ kbId: 'Travel', question }) },
        {
          input: '含大写字母的文档标识',
          run: () => client.document({ ...key, docId: 'Expense-policy' }),
        },
        {
          input: '超过 64 字符的文档标识',
          run: () => client.document({ ...key, docId: `${longestId}a` }),
        },
        ...[0, 1.25, Number.MAX_SAFE_INTEGER + 1].map((version) => ({
          input: `非法版号 ${version}`,
          run: () => client.document({ ...key, version }),
        })),
      ];
      for (const { input, run } of checked) {
        const actual = await observe(run);
        checkEqual(paths, [], `在拼接 URL 前检查${input}`, '没有发出 HTTP 请求');
        checkShape(actual, { code: 'invalid_input' }, `检查${input}`, '报告 invalid_input');
      }

      const longestKey = { ...key, kbId: longestId, docId: longestId };
      const actual = await observe(() => client.document(longestKey));
      checkEqual(
        paths.map((path) => path?.split('/').slice(0, -1).join('/')),
        [`/v1/knowledge-bases/${longestId}/documents/${longestId}`],
        '检查小写标识的长度上限',
        '恰好 64 字符的合法标识可以发请求',
      );
      checkEqual(
        actual,
        { ...longestKey, title: document.title, markdown: document.markdown },
        '解码最长合法标识对应的文档',
        '正常返回同库同文档第 1 版原文',
      );
    },
  );
});

test('HTTP 200 的业务拒答保留 refused 和原因', async () => {
  for (const reason of ['no_evidence', 'ambiguous']) {
    await withinServer(
      (_request, response) => {
        response.end(JSON.stringify({ status: 'refused', answer: null, reason, citations: [] }));
      },
      async (origin) => {
        const actual = await observe(() =>
          createKnowledgeClient({ origin, token }).ask({ kbId: key.kbId, question }),
        );
        checkEqual(
          actual,
          { status: 'refused', reason },
          '把 HTTP 200 的业务拒答作为正常结果返回',
          `返回 refused 和拒答原因 ${reason}`,
        );
      },
    );
  }
});

test('非 2xx 保留 HTTP 状态，有服务错误码时一并返回', async () => {
  const redirectTarget = '/doc-copy';
  for (const sample of [
    { status: 404, content: '{"error":"not_found"}', serverCode: 'not_found' },
    { status: 502, content: '代理返回 HTML' },
    { status: 302, content: '', headers: { Location: redirectTarget } },
  ]) {
    const { status, content, serverCode, headers } = sample;
    let forwarded = false;
    await withinServer(
      (request, response) => {
        if (request.url === redirectTarget) {
          forwarded = true;
          response.end(JSON.stringify(document));
          return;
        }
        response.writeHead(status, headers).end(content);
      },
      async (origin) => {
        const actual = await observe(() => createKnowledgeClient({ origin, token }).document(key));
        checkEqual(
          forwarded,
          false,
          '检查 Fetch 的跳转处理方式',
          '保留原始跳转状态，跳转目标收到零次请求',
        );
        checkShape(
          actual,
          { code: 'http', status, serverCode },
          '正文解码失败后仍根据 HTTP 状态分类',
          serverCode
            ? `报告 http、状态 ${status} 和服务错误码 ${serverCode}`
            : `报告 http 和状态 ${status}`,
        );
      },
    );
  }
});

test('成功响应的截断正文、破损 JSON、错误问答结构或错版原文报 invalid_response', async () => {
  for (const sample of [
    '{',
    JSON.stringify({ ...answer, citations: [] }),
    JSON.stringify({ ...document, version: 2 }),
  ]) {
    await withinServer(
      (_request, response) => response.end(sample),
      async (origin) => {
        const client = createKnowledgeClient({ origin, token });
        const actual = await observe(() =>
          sample.includes('markdown')
            ? client.document(key)
            : client.ask({ kbId: key.kbId, question }),
        );
        checkShape(
          actual,
          { code: 'invalid_response' },
          '检查 HTTP 200 的 JSON 和业务字段，核对返回的文档版号',
          '无效数据统一报告 invalid_response',
        );
      },
    );
  }

  const sending = Promise.withResolvers<ServerResponse>();
  await withinServer(
    (_request, response) => {
      writePartialJson(response);
      sending.resolve(response);
    },
    async (origin) => {
      const headers = observeHeaders(origin);
      const result = observe(() => createKnowledgeClient({ origin, token }).document(key));
      await waitForPending(
        headers,
        result,
        '检查收到响应头后读取正文的处理',
        '已收到 HTTP 200 的响应头，正文仍在读取',
      );
      const response = await sending.promise;
      response.destroy();
      const actual = await waitFor(result, '转换正文断流异常', '报告 invalid_response');
      checkShape(
        actual,
        { code: 'invalid_response' },
        '已收到 HTTP 200，再在正文读取处处理断流',
        '报告 invalid_response',
      );
    },
  );
});

test('未收到响应头时连接中断报 network', async () => {
  await withinServer(
    (request) => request.socket.destroy(),
    async (origin) => {
      const actual = await observe(() => createKnowledgeClient({ origin, token }).document(key));
      checkShape(actual, { code: 'network' }, '转换收到响应头前的连接异常', '报告 network');
    },
  );
});

test('调用前已取消时不发 HTTP 请求，并报 cancelled', async () => {
  let count = 0;
  await withinServer(
    (_request, response) => {
      count += 1;
      response.end(JSON.stringify(document));
    },
    async (origin) => {
      const actual = await observe(() =>
        createKnowledgeClient({ origin, token }).document(key, AbortSignal.abort('离开页面')),
      );
      checkEqual(count, 0, '在发请求前检查 signal 是否已取消', '没有发出 HTTP 请求');
      checkShape(actual, { code: 'cancelled' }, '转换调用前的取消', '报告 cancelled');
    },
  );
});

test('等待响应头或读取正文时取消会中断请求，并报 cancelled', async () => {
  for (const readingBody of [false, true]) {
    const receivedRequest = Promise.withResolvers<void>();
    const connectionClosed = Promise.withResolvers<void>();
    const phase = readingBody ? '读取正文' : '等待响应头';
    await withinServer(
      (_request, response) => {
        response.once('close', () => connectionClosed.resolve());
        if (readingBody) writePartialJson(response);
        receivedRequest.resolve();
      },
      async (origin) => {
        const ready = readingBody ? observeHeaders(origin) : receivedRequest.promise;
        const controller = new AbortController();
        const client = createKnowledgeClient({ origin, token });
        const result = observe(() =>
          readingBody
            ? client.ask({ kbId: key.kbId, question }, controller.signal)
            : client.document(key, controller.signal),
        );
        await waitForPending(ready, result, `在${phase}时触发取消`, `请求已发出，仍在${phase}`);
        controller.abort('用户停止');
        const hint = `在${phase}的异常处理中检查调用者的 signal`;
        const actual = await waitFor(result, hint, '报告 cancelled');
        checkShape(actual, { code: 'cancelled' }, hint, '报告 cancelled');
        await waitFor(
          connectionClosed.promise,
          '把调用者的 signal 传给实际 HTTP 请求',
          '服务端观察到该请求断开',
        );
      },
    );
  }
});
