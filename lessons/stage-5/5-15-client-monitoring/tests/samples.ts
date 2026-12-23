// 判题用的假环境：记下发出去的请求，造各种错误。
import { vi } from 'vitest';
import type { MonitorOptions } from '../solution/src/diagnostics/monitor.ts';
import type { Context, Report } from '../solution/src/diagnostics/report.ts';

export const ORIGIN = window.location.origin;

/** 用指定的堆栈造一个错误。Chrome 的堆栈第一行带着消息原文 */
export function errorAt<Type extends Error>(error: Type, ...places: string[]): Type {
  const lines = places.map((place) => `    at handle (${place})`);
  error.stack = [`${error.name}: ${error.message}`, ...lines].join('\n');
  return error;
}

export const context: Context = {
  release: '2.4.0',
  route: '/runs/:runId',
  visitId: 'visit-a1',
  sessionId: 'session_7',
  runId: 'run_1042',
  traceId: 'a'.repeat(32),
};

export const ok = (status = 200) => new Response(null, { status });

type Sent = { url: string; keepalive: boolean; signal: AbortSignal | undefined; reports: Report[] };

/** 收下 fetch 和 sendBeacon 两种办法发出去的批次 */
export function outbox(answer: () => Promise<Response> = () => Promise.resolve(ok())) {
  const sent: Sent[] = [];
  const requests: Request[] = [];
  const reading: Promise<void>[] = [];
  function keep(url: string, keepalive: boolean, signal: AbortSignal | undefined, body: Blob) {
    const index = sent.push({ url, keepalive, signal, reports: [] }) - 1;
    reading.push(
      body.text().then((text) => {
        sent[index]!.reports = JSON.parse(text) as Report[];
      }),
    );
  }
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(
      new URL(input instanceof Request ? input.url : input, ORIGIN),
      init,
    );
    requests.push(request);
    const keepalive = init?.keepalive ?? false;
    const { pathname } = new URL(request.url);
    // 正文按字符串原样取，不等流读完
    const body = typeof init?.body === 'string' ? init.body : '[]';
    sent.push({ url: pathname, keepalive, signal: init?.signal ?? undefined, reports: [] });
    sent.at(-1)!.reports = JSON.parse(body) as Report[];
    return answer();
  });
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string, body: BodyInit) => {
      const blob = body instanceof Blob ? body : new Blob([body as string]);
      keep(new URL(url, ORIGIN).pathname, true, undefined, blob);
      return true;
    },
  });
  return {
    send,
    sent,
    requests,
    reports: async () => {
      await Promise.all(reading);
      return sent.flatMap((batch) => batch.reports);
    },
  };
}

export type Outbox = ReturnType<typeof outbox>;
export type Options = Partial<MonitorOptions>;

export function hidePage(state: 'hidden' | 'visible' = 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden');
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  if (state === 'hidden') window.dispatchEvent(new Event('pagehide'));
}

/** 判题用的是假时间，AbortSignal.timeout 却按真实时间走，换成跟着假时间走的 */
export const nativeTimeouts = new Set<object>();
export function fakeSignalTimeout() {
  nativeTimeouts.clear();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay) => {
    const controller = new AbortController();
    nativeTimeouts.add(controller);
    setTimeout(() => {
      nativeTimeouts.delete(controller);
      controller.abort(new DOMException('signal timed out', 'TimeoutError'));
    }, delay);
    return controller.signal;
  });
}

const named = (name: string) => Object.assign(new Error('x'), { name });
const coded = (code: string) => Object.assign(new Error('x'), { code });

/** 执行一段会出错的代码，拿到浏览器自己造的错误 */
function caught(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return error;
  }
}

/** 会漏的几类内容，中英文都有，全是编造的：说明、不能出现的文字、错误、组件线索 */
export function leaks(): [string, string, unknown, string?][] {
  const drafts = undefined as unknown as Record<string, unknown>;
  const at = `${ORIGIN}/assets/a-D3fG8hJk.js:1:2`;
  const forged = () =>
    errorAt(new Error(`导出失败\n    at ${ORIGIN}/assets/KKKK-salary26.js:1:1`), at);
  const inPage = (path: string) => errorAt(new TypeError('x'), `${ORIGIN}${path}:14:55`, at);
  return [
    ['消息里有姓名', '张伟', new Error('token=张伟 已过期')],
    ['消息里有密钥', 'AAAA1111', new Error('invalid key sk-test-AAAA1111')],
    ['密钥 is not defined', 'BBBB2222', new Error('sk_test_BBBB2222 is not defined')],
    ['变量名是用户起的', 'zhangwei', new ReferenceError('zhangwei_salary is not defined')],
    ['令牌 is not a function', 'CCCC3333', new Error('eyJhbGciOi.CCCC3333.sig is not a function')],
    ['用输入的名字取 undefined', 'LiXiaoming', caught(() => drafts['LiXiaoming'])],
    ['JSON.parse 失败', '张伟', caught(() => JSON.parse('{"备注": 张伟的行程}'))],
    ['JSON.parse 失败，内容是英文', 'Alice', caught(() => JSON.parse('Alice Wong, 2 nights'))],
    ['消息是一句英文提问', 'Alice', new Error('How much can Alice Wong claim for two nights')],
    ['消息里有手机号', '13800138000', new Error('13800138000 already exists')],
    ['消息里有邮箱', 'dddd@', new Error('user dddd@example.test not found')],
    ['消息里有文件路径', 'eeee', new Error("ENOENT: '/Users/eeee/contract.pdf'")],
    [
      '消息里有带令牌的网址',
      'FFFF4444',
      new TypeError(`Failed to fetch dynamically imported module: ${ORIGIN}/a.js?token=FFFF4444`),
    ],
    ['React 的消息里有对象的键', 'zhangwei', new Error('Minified React error #31; [zhangwei]')],
    ['类名是人名', 'GongYeqi', named('GongYeqi')],
    ['类名是中文', '张伟', named('张伟')],
    ['代号是人名', 'huang_xiao', coded('huang_xiao')],
    ['代号是密钥', 'sk_live', coded('sk_live_abcdefghijkl')],
    ['代号是中文', '张伟', coded('找不到张伟')],
    ['抛出一段文字', 'gggg@', 'gggg@example.test'],
    ['抛出一段文字，像浏览器的句式', 'WangWu', 'WangWu is not defined'],
    ['抛出一个对象', 'HHHH5555', { apiKey: 'HHHH5555', question: '张伟的提问' }],
    ['错误的 cause', 'IIII6666', new Error('x', { cause: new Error('IIII6666') })],
    [
      '几个请求一起失败，子错误里有姓名',
      '张伟',
      new AggregateError([new Error('张伟的行程没查到'), '张伟'], '全部失败'),
    ],
    [
      '错误对象上多带的属性',
      'UUUU1111',
      Object.assign(new Error('x'), { userName: 'UUUU1111', request: { body: 'UUUU1111' } }),
    ],
    [
      '消息里另起一行，长得像位置',
      'KKKK',
      errorAt(new Error(`导出失败\n    at ${ORIGIN}/assets/KKKK-salary.js:1:1`), at),
    ],
    [
      '消息里夹着一行位置，消息后来被改短了',
      'KKKK',
      Object.assign(forged(), { message: '第 3 份没有导出' }),
    ],
    [
      '堆栈后面拼着另一个错误的堆栈',
      'KKKK',
      Object.assign(new Error('x'), {
        stack: `${errorAt(new Error('x'), at).stack}\nCaused by: ${forged().stack}`,
      }),
    ],
    [
      '堆栈后面拼着另一个错误，它的消息里有邮箱',
      'KKKK',
      Object.assign(new Error('x'), {
        stack: `${errorAt(new Error('x'), at).stack}\nCaused by: Error: 找不到 lin@example.test\n    at ${ORIGIN}/assets/KKKK-salary26.js:1:1`,
      }),
    ],
    [
      '堆栈里一层调用都没有，消息长得像 Firefox 的一层',
      'KKKK',
      errorAt(new Error(`a@${ORIGIN}/assets/KKKK-salary26.js:1:1`)),
    ],
    ['用户上传的文件放在 /assets 下', 'zhangwei', inPage('/assets/uploads/zhangwei-B1xK9vQ2.js')],
    ['/assets 下的 PDF', 'LLLL', inPage('/assets/LLLL-salary.pdf')],
    ['页面地址就在 /assets 下', 'NNNN0000', inPage('/assets/NNNN0000')],
    ['页面地址就在 /src 下', 'NNNN0000', inPage('/src/NNNN0000')],
    ['用户的代码给自己起了名字', 'XXXX3333', inPage('/assets/XXXX3333-by-user.js')],
    ['组件的 displayName 是中文', '张伟', new Error('x'), `\n    at 张伟的节点 (${at})`],
    ['displayName 里有空格', 'Alice', new Error('x'), '\n    at Alice Wong (<anonymous>)'],
    ['页面里直接写的脚本出错，地址里有邀请码', 'NNNN0000', inPage('/invite/NNNN0000abc')],
    ['页面地址里有邮箱', 'mmmm', inPage('/invite/mmmm@example.test')],
    ['页面地址是文件名', '机密', inPage(encodeURI('/files/机密.pdf'))],
    ['脚本地址带着查询参数', 'QQQQ8888', inPage('/assets/b-E5tY6uIo.js?token=QQQQ8888')],
    [
      '组件线索里有页面地址和查询参数',
      'RRRR9999',
      new Error('x'),
      `\n    at A (${ORIGIN}/invite/RRRR9999:1:1)\n    at B (${ORIGIN}/assets/b-E5tY6uIo.js?t=RRRR9999:1:1)`,
    ],
    ['堆栈里的网址不合法', 'SSSS', errorAt(new Error('x'), 'http://[SSSS:1:2')],
    ['堆栈不是文字', 'TTTT', Object.assign(new Error('x'), { stack: { text: 'TTTT' } })],
  ];
}
