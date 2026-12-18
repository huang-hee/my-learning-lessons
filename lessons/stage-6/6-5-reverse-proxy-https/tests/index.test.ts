import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, get, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test as vitestTest } from 'vitest';
import type * as ServerModule from '../solution/src/index.ts';
import type * as TimingModule from '../solution/src/timing.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const { makeHandler } = (await import(join(target, 'src/index.ts'))) as typeof ServerModule;
const { classify } = (await import(join(target, 'src/timing.ts'))) as typeof TimingModule;

const first = 'data: 差旅制度 v2\n\n';
const second = 'data: 住宿每晚 650 元，等待人工确认\n\n';
const done = 'data: [DONE]\n\n';

class CheckFailure extends Error {}

function fail(situation: string, expected: string, actual: string): never {
  throw new CheckFailure(`${situation}\n期望：${expected}\n实际：${actual}`);
}

function describe(value: unknown) {
  return value === undefined
    ? '没有结果'
    : inspect(value, { breakLength: Infinity, compact: true, customInspect: false });
}

function check(actual: unknown, expected: unknown, situation: string) {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(situation, describe(expected), describe(actual));
  }
}

function test(title: string, verify: () => void | Promise<void>) {
  vitestTest(title, async () => {
    try {
      await verify();
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      fail(`检查「${title}」时遇到异常`, title, `执行中断（${describe(error)}）`);
    }
  });
}

async function withServer(
  pause: Parameters<typeof makeHandler>[0],
  verify: (port: number) => Promise<void>,
) {
  const handler = makeHandler(pause);
  let handlerFailure: { error: unknown } | undefined;
  const server = createServer((req, res) => {
    void Promise.resolve()
      .then(() => handler.call(server, req, res))
      .catch((error: unknown) => {
        handlerFailure = { error };
        res.destroy();
      });
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('判题无法取得临时端口');
    await verify(address.port);
  } catch (error) {
    if (handlerFailure) throw handlerFailure.error;
    throw error;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function request(port: number, path = '/events') {
  return new Promise<IncomingMessage>((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, signal: AbortSignal.timeout(1500) }, resolve).once(
      'error',
      reject,
    );
  });
}

test('未知路径返回 404', async () => {
  await withServer(undefined, async (port) => {
    const response = await request(port, '/missing');
    response.resume();
    check(response.statusCode, 404, '请求了一个没有注册的路径');
  });
});

test('事件接口用 SSE 内容类型返回 200', async () => {
  await withServer(
    async () => {},
    async (port) => {
      const response = await request(port);
      response.resume();
      check(response.statusCode, 200, '请求 /events 后读取响应状态');
      check(
        response.headers['content-type']?.split(';')[0]?.trim().toLowerCase(),
        'text/event-stream',
        '读取 /events 的 Content-Type',
      );
    },
  );
});

test('上游暂停期间仍能读到首个完整事件', async () => {
  const gate = Promise.withResolvers<void>();
  try {
    await withServer(
      () => gate.promise,
      async (port) => {
        let text = '';
        try {
          const response = await request(port);
          response.setEncoding('utf8');
          for await (const chunk of response) {
            text += String(chunk);
            if (text.includes('\n\n')) break;
          }
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            fail(
              '检查 src/index.ts 在上游暂停期间是否已发出首个 SSE 事件',
              '放行第二段前读到一条以空行结束的完整正文事件',
              text ? `等待超时，只收到 ${describe(text)}` : '等待超时，未读到首个完整事件',
            );
          }
          throw error;
        }
        check(text, first, '在放行第二段前尝试读取首个 SSE 事件');
      },
    );
  } finally {
    gate.resolve();
  }
});

test('答复包含两段有序事件并以 [DONE] 结束', async () => {
  await withServer(
    async () => {},
    async (port) => {
      const response = await request(port);
      response.setEncoding('utf8');
      let text = '';
      for await (const chunk of response) text += String(chunk);
      check(text, first + second + done, '读完 /events 的响应体');
    },
  );
});

type Directive = { words: string[]; children?: Directive[] };

// 读本实验使用的 Nginx 指令子集。运行真实 Nginx 再验证完整语法和行为。
function readDirectives(source: string) {
  const tokens = source.matchAll(/#[^\n]*|"[^"]*"|'[^']*'|[{};]|[^\s{};#'"]+/g);
  const lineAt = (index: number) => source.slice(0, index).split('\n').length;
  let directiveStart = 0;
  const root: Directive[] = [];
  const stack = [root];
  let words: string[] = [];
  for (const { 0: token, index } of tokens) {
    if (token.startsWith('#')) continue;
    const current = stack.at(-1);
    if (!current) break;
    if (token === '{') {
      const children: Directive[] = [];
      current.push({ words, children });
      stack.push(children);
      words = [];
    } else if (token === ';') {
      current.push({ words });
      words = [];
    } else if (token === '}') {
      if (words.length) {
        fail(
          `lab/nginx.conf 第 ${lineAt(directiveStart)} 行的指令尚未结束`,
          '在普通指令末尾加分号',
          `「${words.join(' ')}」后在第 ${lineAt(index)} 行直接遇到右花括号`,
        );
      }
      if (stack.length === 1) {
        fail(
          `检查 lab/nginx.conf 第 ${lineAt(index)} 行`,
          '每个右花括号都有对应的左花括号',
          '读到多余的右花括号',
        );
      }
      stack.pop();
    } else {
      if (words.length === 0) directiveStart = index;
      words.push(token.replace(/^['"]|['"]$/g, ''));
    }
  }
  if (stack.length !== 1 || words.length) {
    fail(
      '读到 lab/nginx.conf 文件末尾',
      '普通指令以分号结束，区块以右花括号结束',
      words.length
        ? `第 ${lineAt(directiveStart)} 行的「${words.join(' ')}」尚未结束`
        : '还有未闭合的区块',
    );
  }
  return root;
}

async function routeConfig(path: string) {
  const source = await readFile(join(target, 'lab/nginx.conf'), 'utf8');
  const http = readDirectives(source).find(({ words }) => words[0] === 'http')?.children ?? [];
  const server = http.find(({ words }) => words[0] === 'server')?.children ?? [];
  const locations = server.filter(({ words }) => words[0] === 'location');
  const location =
    locations.find(({ words }) => words[1] === '=' && words[2] === path) ??
    locations
      .filter(({ words }) => words[1]?.startsWith('/') && path.startsWith(words[1]))
      .sort((a, b) => (b.words[1]?.length ?? 0) - (a.words[1]?.length ?? 0))[0];
  const local = location?.children ?? [];
  const explicit = (name: string, directives: Directive[]) =>
    directives.find(({ words }) => words[0] === name)?.words[1];
  const proxyPass = explicit('proxy_pass', local);
  // 固定单后端的 upstream 组与直接填写同一个地址等价。
  const namedGroup = http.find(
    ({ words }) => words[0] === 'upstream' && proxyPass === `http://${words[1]}/events`,
  );
  const backends = namedGroup?.children?.filter(({ words }) => words[0] === 'server');
  const upstream =
    backends?.length === 1 && !backends[0]?.words.includes('down')
      ? `http://${backends[0]?.words[1]}/events`
      : proxyPass;
  return {
    upstream,
    buffering:
      explicit('proxy_buffering', local) ??
      explicit('proxy_buffering', server) ??
      explicit('proxy_buffering', http) ??
      'on',
  };
}

test('/buffered 转发同一个上游接口并保留响应缓冲', async () => {
  check(
    await routeConfig('/buffered'),
    { upstream: 'http://upstream:8080/events', buffering: 'on' },
    '检查 lab/nginx.conf 中 /buffered 生效的上游和响应缓冲设置',
  );
});

test('/stream 转发同一个上游接口并关闭响应缓冲', async () => {
  check(
    await routeConfig('/stream'),
    { upstream: 'http://upstream:8080/events', buffering: 'off' },
    '检查 lab/nginx.conf 中 /stream 生效的上游和响应缓冲设置',
  );
});

test('用首段和 [DONE] 的时间差区分逐段与集中到达', () => {
  check(classify({ firstMs: 70, doneMs: 270 }), '逐段到达', '两个事件相差 200 毫秒');
  check(classify({ firstMs: 70, doneMs: 269 }), '集中到达', '两个事件相差 199 毫秒');
  check(classify({ firstMs: 1400, doneMs: 1400 }), '集中到达', '两个事件在同一批读到');
});

test('缺少事件或事件时间无效时返回证据不足', () => {
  check(classify({ firstMs: 12 }), '证据不足', '有首段但没有 [DONE]');
  check(classify({ doneMs: 200 }), '证据不足', '有 [DONE] 但没有首段');
  check(classify({ firstMs: 200, doneMs: 20 }), '证据不足', '结束时间早于首段');
  check(classify({ firstMs: -1, doneMs: 400 }), '证据不足', '首段比请求还早');
  check(classify({ firstMs: NaN, doneMs: 300 }), '证据不足', '首段时间不是有限数字');
  check(classify({ firstMs: 20, doneMs: Infinity }), '证据不足', '终点时间不是有限数字');
});
