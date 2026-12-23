import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Component, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import type * as RoutesModule from '../solution/src/app/routes.ts';
import type * as WireModule from '../solution/src/app/wire.ts';
import type * as DescribeModule from '../solution/src/diagnostics/describe-error.ts';
import type * as MonitorModule from '../solution/src/diagnostics/monitor.ts';
import type * as PickModule from '../solution/src/diagnostics/pick-fields.ts';
import type { Report } from '../solution/src/diagnostics/report.ts';
import type * as MeterModule from '../solution/src/diagnostics/stream-meter.ts';
import type * as GatewayModule from '../solution/src/gateway/gateway.ts';
import {
  context,
  errorAt,
  fakeSignalTimeout,
  hidePage,
  leaks,
  nativeTimeouts,
  ok,
  ORIGIN,
  outbox,
  type Options,
} from './samples.ts';
import { check, requirement as declare, unmet } from './support.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = <T,>(file: string) => import(join(target, 'src', file)) as Promise<T>;
const requirement = (name: string, run: () => void | Promise<void>) => declare(name, target, run);

const { describeError } = await load<typeof DescribeModule>('diagnostics/describe-error.ts');
const { pickFields } = await load<typeof PickModule>('diagnostics/pick-fields.ts');
const { createMonitor } = await load<typeof MonitorModule>('diagnostics/monitor.ts');
const { createStreamMeter } = await load<typeof MeterModule>('diagnostics/stream-meter.ts');
const { gatewayHooks, rootOptions } = await load<typeof WireModule>('app/wire.ts');
const { placeOf } = await load<typeof RoutesModule>('app/routes.ts');
const { createGateway } = await load<typeof GatewayModule>('gateway/gateway.ts');

const DESCRIBE = 'src/diagnostics/describe-error.ts';
const PICK = 'src/diagnostics/pick-fields.ts';
const CAPTURE = 'src/diagnostics/capture.ts';
const GATE = 'src/diagnostics/error-gate.ts';
const MONITOR = 'src/diagnostics/monitor.ts';
const WIRE = 'src/app/wire.ts';
const TRANSPORT = 'src/diagnostics/transport.ts';
const METER = 'src/diagnostics/stream-meter.ts';
const SAMPLING = 'src/diagnostics/sampling.ts';

const undo: (() => void)[] = [];
const ignore = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  fakeSignalTimeout();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // 还没写采集时 window 上没有别的监听，Vitest 会把测试派发的错误当成自己的意外
  window.addEventListener('error', ignore);
});
afterEach(() => {
  window.removeEventListener('error', ignore);
  for (const run of undo.splice(0)) run();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function start(options: Options = {}, answer?: () => Promise<Response>) {
  const box = outbox(answer);
  const monitor = createMonitor({
    context: () => context,
    rates: { action: 1, metric: 1 },
    send: box.send,
    ...options,
  });
  undo.push(() => monitor.dispose());
  return {
    ...box,
    monitor,
    /** 等足够久，让攒着的都发出去 */
    settle: async () => {
      await vi.advanceTimersByTimeAsync(30_000);
      return box.reports();
    },
  };
}

// ---- 第 1 步：报什么 ----

requirement('错误带上类型、代号和自己代码里的位置，同一处的指纹相同，别处的不同', () => {
  const broken = errorAt(
    new TypeError("Cannot read properties of undefined (reading 'arguments')"),
    `${ORIGIN}/assets/index-B1xK9vQ2.js:1:20344`,
    'https://cdn.example.test/analytics.js:3:7',
    `${ORIGIN}/assets/vendor-9cdT4mLe.js:2:88`,
  );
  const info = describeError(broken);
  check(info.type, 'TypeError', '读取 undefined 的属性，看错误类型', DESCRIBE);
  check(
    info.frames,
    ['/assets/index-B1xK9vQ2.js:1:20344', '/assets/vendor-9cdT4mLe.js:2:88'],
    '堆栈里有自己的两层、别人域名的一层，看留下的位置',
    DESCRIBE,
  );
  check(
    info.message?.startsWith('Cannot read properties of undefined'),
    true,
    '浏览器自己的句式，看有没有留下「Cannot read properties of undefined」',
    DESCRIBE,
  );
  // 消息很短，正好也出现在后面的位置里
  const firefox = new TypeError('a');
  firefox.stack = `ask@${ORIGIN}/assets/index-B1xK9vQ2.js:1:500\n@${ORIGIN}/assets/index-B1xK9vQ2.js:1:600\n`;
  check(
    describeError(firefox).frames,
    ['/assets/index-B1xK9vQ2.js:1:500', '/assets/index-B1xK9vQ2.js:1:600'],
    'Firefox 写法的堆栈，看留下的位置',
    DESCRIBE,
  );
  const timeout = Object.assign(new Error('没有等到'), { code: 'model_timeout' });
  check(describeError(timeout).code, 'model_timeout', '业务错误自己带的代号', DESCRIBE);

  const place = `${ORIGIN}/assets/index-B1xK9vQ2.js:1:20344`;
  const print = (error: unknown, stack?: string) => describeError(error, stack).fingerprint;
  const first = print(errorAt(new Error('员工 1001 不存在'), place));
  check(
    print(errorAt(new Error('员工 1002 不存在'), place)) === first,
    true,
    '同一处抛出两次，消息里的编号不同，看指纹是否相同',
    DESCRIBE,
  );
  const others: [string, Error][] = [
    ['换一个位置', errorAt(new Error('员工 1001 不存在'), place.replace('20344', '20345'))],
    ['换一个类型', errorAt(new TypeError('员工 1001 不存在'), place)],
    [
      '同一处抛出不同的代号',
      errorAt(Object.assign(new Error('失败'), { code: 'model_timeout' }), place),
    ],
  ];
  for (const [what, error] of others) {
    check(print(error) !== first, true, `${what}，看指纹是否不同`, DESCRIBE);
  }

  // React 自己抛的错，堆栈里全是 React 的位置，只有组件线索不同
  const inside = (column: number) =>
    `\n    at p (<anonymous>)\n    at Card (${ORIGIN}/assets/index-B1xK9vQ2.js:9:${column})`;
  const react = () => errorAt(new Error('Minified React error #31; visit …'), place);
  check(
    ['Card', '/assets/index-B1xK9vQ2.js:9:120'].every((part) =>
      describeError(react(), inside(120)).components?.[0]?.includes(part),
    ),
    true,
    'React 抛错时给了组件线索，看第一个组件有没有名字和位置',
    DESCRIBE,
  );
  check(
    print(react(), inside(120)) === print(react(), inside(340)),
    false,
    'React 在同一处抛错，出错的组件不同，看指纹是否相同',
    DESCRIBE,
  );
  check(
    print(react(), `\n    at PolicyNote${inside(120)}`) ===
      print(react(), `\n    at QuotaNote${inside(120)}`),
    false,
    '出错的组件在线索里只有名字、没有位置，名字不同，看指纹是否相同',
    DESCRIBE,
  );
  check(
    print(react(), inside(120)) === print(react(), inside(120)),
    true,
    '同一个组件出错两次，看指纹是否相同',
    DESCRIBE,
  );
});

requirement('用户内容、密钥和地址带不出去，只有登记过的事件和字段能上报', async () => {
  for (const [what, secret, error, stack] of leaks()) {
    const text = JSON.stringify(describeError(error, stack));
    // 地址里的中文会变成百分号编码
    if (text.includes(secret) || text.includes(encodeURI(secret))) {
      unmet(what, `上报里没有「${secret}」`, text, DESCRIBE);
    }
  }
  for (const thrown of [undefined, null, 42, { a: 1 }]) describeError(thrown);

  // 摘要要是只由消息算出来，拿一份人名表挨个算就能对上
  const digest = describeError(new Error('张伟')).digest;
  vi.resetModules();
  const again = await load<typeof DescribeModule>('diagnostics/describe-error.ts');
  if (digest !== undefined && digest === again.describeError(new Error('张伟')).digest) {
    unmet('重新打开页面，同一条消息的摘要', '和上次不同', digest, DESCRIBE);
  }

  const routes: [string, { route: string; runId?: string }][] = [
    ['/runs/run_1042', { route: '/runs/:runId', runId: 'run_1042' }],
    ['/runs/zhangwei@example.test', { route: '/runs/:runId' }],
    ['/invite/NNNN0000abc', { route: '/invite/:code' }],
    ['/files/salary.pdf', { route: 'unknown' }],
  ];
  for (const [address, place] of routes) {
    check(placeOf(address), place, `打开 ${address}，看上报的页面和运行`, 'src/app/routes.ts');
  }

  check(pickFields('__proto__', {}), undefined, '记一个没登记的事件 __proto__', PICK);
  check(pickFields('user_typed', { text: '张伟' }), undefined, '记一个没登记的事件', PICK);
  check(pickFields('run_opened'), {}, '记一个没有字段的事件，不传数据', PICK);
  check(
    pickFields('question_sent', { chars: 27, question: 'two nights', apiKey: 'demo-key' }),
    { chars: 27 },
    '提问事件多带了问题正文和密钥，看留下的字段',
    PICK,
  );
  check(
    pickFields('request_finished', { operation: 'zhangwei', status: '张伟', duration: 38.4 }),
    { duration: 38 },
    '登记过的字段里塞了文字，看留下的字段',
    PICK,
  );
  check(
    pickFields('request_finished', { operation: 'reply', status: 200, duration: NaN }),
    { operation: 'reply', status: 200 },
    '耗时是 NaN，看留下的字段',
    PICK,
  );
  check(
    pickFields('page_vitals', { lcp: -1, cls: 0.12345, longTasks: Infinity }),
    { cls: 0.123 },
    '负数、小数和无穷大，看留下的字段',
    PICK,
  );
});

// ---- 第 2 步：在哪采 ----

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? '出错了' : this.props.children;
  }
}

function Broken(): ReactNode {
  throw errorAt(new RangeError('渲染失败'), `${ORIGIN}/assets/run-C7dW2hXk.js:1:9`);
}

async function renderBroken(monitor: MonitorModule.Monitor, node: ReactNode) {
  const root = createRoot(document.createElement('div'), rootOptions(monitor));
  // React 的调度器用的是真实时间，这里让它当场渲染完
  flushSync(() => root.render(node));
  flushSync(() => root.unmount());
  await vi.advanceTimersByTimeAsync(100);
}

requirement(
  '脚本错误、没人处理的拒绝、资源加载失败和 React 渲染错误都会上报，渲染错误带着组件线索',
  async () => {
    const { monitor, settle, reports } = start();
    const seen = async (what: string, where: string, source: string, type?: string) => {
      const found = (await settle()).filter((report) => report.kind === 'error');
      check(
        found.map((report) => [report.source, type && report.error?.type]).at(-1),
        [source, type],
        `${what}，看最后一条上报的来源和类型`,
        where,
      );
    };
    window.dispatchEvent(
      new ErrorEvent('error', {
        error: errorAt(new TypeError('a'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:1`),
      }),
    );
    await seen('点击处理函数里抛错', CAPTURE, 'script', 'TypeError');

    const rejection = new Event('unhandledrejection', { cancelable: true });
    const reason = errorAt(new RangeError('b'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:2`);
    Object.defineProperty(rejection, 'reason', { value: reason });
    window.dispatchEvent(rejection);
    await seen('Promise 拒绝没有人处理', CAPTURE, 'promise', 'RangeError');
    check(rejection.defaultPrevented, false, '浏览器自己的报错是否被拦掉', CAPTURE);

    const fail = (tag: 'img' | 'script', src: string) => {
      const element = document.createElement(tag);
      element.setAttribute('src', src);
      document.body.append(element);
      element.dispatchEvent(new Event('error'));
      element.remove();
    };
    fail('img', '/uploads/zhangwei-id.png?token=JJJJ7777');
    await seen('图片加载失败', CAPTURE, 'resource');
    fail('script', '/assets/export-9a1Lp7Rw.js');
    await seen('按需下载的脚本加载失败', CAPTURE, 'resource');
    const lost = JSON.stringify(await reports());
    check(lost.includes('zhangwei-id'), false, '用户上传的图片没加载到，地址是否报上去', CAPTURE);
    check(lost.includes('export-9a1Lp7Rw.js'), true, '自己的脚本没加载到，能否看出是哪个', CAPTURE);

    await renderBroken(
      monitor,
      <Boundary>
        <Broken />
      </Boundary>,
    );
    await seen('渲染时抛错，被错误边界接住', WIRE, 'render', 'RangeError');
    const before = (await settle()).length;
    await renderBroken(monitor, <Broken />);
    await settle();
    check((await settle()).length > before, true, '渲染时抛错，没有错误边界，是否上报', WIRE);

    const stacks: (string | undefined)[] = [];
    const watched = {
      ...monitor,
      reportError: (_error: unknown, _source?: unknown, stack?: string) => stacks.push(stack),
    };
    await renderBroken(
      watched,
      <Boundary>
        <Broken />
      </Boundary>,
    );
    await renderBroken(watched, <Broken />);
    check(
      stacks.map((stack) => stack?.includes('Broken')),
      [true, true],
      '有边界、没有边界各出错一次，reportError 是否收到了 React 给的组件线索',
      WIRE,
    );
  },
);

requirement('同一个错误只报一次，短时间内重复的合并成一条并记下次数', async () => {
  const { monitor, settle, reports } = start();
  const once = errorAt(new TypeError('同一个对象'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:1`);
  monitor.reportError(once, 'render');
  monitor.reportError(once, 'handled');
  const total = (list: Report[], place: string) =>
    list.filter((report) => report.error?.frames[0] === place);
  const count = (list: Report[]) => list.reduce((sum, report) => sum + report.count, 0);
  check(
    count(total(await settle(), '/assets/a-D3fG8hJk.js:1:1')),
    1,
    '同一个错误对象从两个地方报上来，数总次数',
    GATE,
  );

  for (let index = 0; index < 50; index += 1) {
    monitor.reportError(errorAt(new Error(`第 ${index} 次`), `${ORIGIN}/assets/a-D3fG8hJk.js:1:2`));
    await vi.advanceTimersByTimeAsync(20);
  }
  monitor.reportError(errorAt(new Error('另一处'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:3`));
  await vi.advanceTimersByTimeAsync(3000);
  check(
    total(await reports(), '/assets/a-D3fG8hJk.js:1:3').length,
    1,
    '一处错误正在合并时，另一处出错，三秒后数它的上报',
    GATE,
  );
  const merged = total(await settle(), '/assets/a-D3fG8hJk.js:1:2');
  check(count(merged), 50, '一秒内同一处出错 50 次，把各条的次数加起来', GATE);
  if (merged.length > 3) {
    unmet('一秒内同一处出错 50 次，数上报条数', '合并成一两条', `${merged.length} 条`, GATE);
  }
});

requirement(
  '上报带着出事那一刻的版本、页面、编号和之前的操作，流式中断带的是那次提问的编号',
  async () => {
    let runId = 'run_1042';
    const extra = { email: 'zhangwei@example.test' };
    const { monitor, settle } = start({ context: () => ({ ...context, runId, ...extra }) });
    for (let index = 0; index < 25; index += 1) {
      monitor.record('citation_opened', { position: index });
      await vi.advanceTimersByTimeAsync(1000);
    }
    monitor.record('question_sent', { chars: 27, question: 'two nights in 杭州' });
    await vi.advanceTimersByTimeAsync(1000);
    const again = () =>
      monitor.reportError(errorAt(new TypeError('x'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:1`));
    again();
    again();
    await vi.advanceTimersByTimeAsync(500);
    runId = 'run_1041';
    const reports = await settle();
    const errors = reports.filter((item) => item.kind === 'error');
    const [report] = errors;
    if (!report) unmet('报一个错误，等 30 秒', '收到一条错误', '没有收到', MONITOR);
    for (const { release, route, visitId, sessionId, traceId, ...rest } of errors) {
      check(
        { release, route, visitId, sessionId, runId: rest.runId, traceId },
        { ...context },
        '在 run_1042 里连着出错两次，半秒后切到 run_1041，看每条错误带着的环境',
        MONITOR,
      );
    }
    const trail = report.trail ?? [];
    check(trail.length, 20, '出错前操作了 26 次，数带上的最近操作', MONITOR);
    check(
      trail.at(-1),
      { name: 'question_sent', ago: 1000, data: { chars: 27 } },
      '最近的一步操作',
      MONITOR,
    );
    const action = reports.find((item) => item.name === 'question_sent');
    check(action?.kind, 'action', '提问这一条的类别', MONITOR);
    check(action?.data, { chars: 27 }, '提问这一条带的数据', MONITOR);
    const text = JSON.stringify(reports);
    for (const secret of ['two nights', '杭州', 'zhangwei']) {
      if (text.includes(secret)) {
        unmet('环境和事件里多带了用户内容', `上报里没有「${secret}」`, '有', MONITOR);
      }
    }
    check(
      new Set(reports.map((item) => item.id)).size,
      reports.length,
      '每条的编号不重复',
      MONITOR,
    );

    // 在 run_1042 提问，回答到一半切到 run_1041，然后连接断开
    runId = 'run_1042';
    const asked = { traceparent: '' };
    let stream!: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>;
    const gateway = createGateway(gatewayHooks(monitor), (url, init) => {
      if (url !== '/api/reply') return Promise.resolve(Response.json({ title: '', steps: 1 }));
      asked.traceparent = new Headers(init?.headers).get('traceparent') ?? '';
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array<ArrayBuffer>>({
            start: (controller) => void (stream = controller),
          }),
        ),
      );
    });
    const reply = gateway.reply('x', () => {}, new AbortController().signal).catch(() => {});
    await vi.advanceTimersByTimeAsync(400);
    stream.enqueue(new TextEncoder().encode('国内'));
    await vi.advanceTimersByTimeAsync(400);
    runId = 'run_1041';
    await gateway.loadRun(runId);
    stream.error(new TypeError('network error'));
    await reply;
    const cut = (await settle()).filter(
      (item) => item.error?.code === 'stream_interrupted' || item.name === 'reply_finished',
    );
    check(
      cut.filter((item) => item.kind === 'error').length,
      1,
      '回答到一半连接断开，数收到的错误',
      MONITOR,
    );
    // 这次回答的指标要到第 4 步才有
    for (const item of cut) {
      check(
        [item.runId, item.traceId],
        ['run_1042', asked.traceparent.split('-')[1]],
        `在 run_1042 提问，回答到一半切到 run_1041 后断开，看 ${item.name} 带着的运行编号、追踪编号`,
        MONITOR,
      );
    }
  },
);

// ---- 第 3 步：怎样送 ----

const actions = (monitor: MonitorModule.Monitor, from: number, to: number) => {
  for (let index = from; index < to; index += 1) {
    monitor.record('citation_opened', { position: index });
  }
};
const positions = (reports: readonly Report[]) =>
  reports.map((report) => report.data?.['position']);
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => from + index);

const idsOf = (batches: readonly { reports: readonly Report[] }[]) =>
  new Set(batches.flatMap((batch) => batch.reports.map((report) => report.id)));
const place = (index: number) => `${ORIGIN}/assets/a-D3fG8hJk.js:1:${index}`;
const errors = (monitor: MonitorModule.Monitor, from: number, to: number) => {
  for (let index = from; index < to; index += 1) {
    monitor.reportError(errorAt(new Error('x'), place(index)));
  }
};

requirement('每批最多八条，满四十条先丢操作后丢错误，丢了几条跟着下一批报上去', async () => {
  const states: { pending: number; dropped: number }[] = [];
  const last = () => [states.at(-1)?.pending, states.at(-1)?.dropped];
  let answer: (response: Response) => void = () => {};
  const { monitor, sent, settle } = start(
    { onChange: (state) => states.push(state) },
    () => new Promise((resolve) => (answer = resolve)),
  );
  const drain = async (turns: number) => {
    for (let turn = 0; turn < turns; turn += 1) {
      answer(ok());
      await vi.advanceTimersByTimeAsync(1100);
    }
  };
  actions(monitor, 0, 41);
  check(last(), [40, 1], '连着记 41 个操作，看没确认的和丢弃的', TRANSPORT);
  void monitor.flush();
  void monitor.flush();
  await vi.advanceTimersByTimeAsync(1500);
  check(sent.length, 1, '第一个请求还没有回应，手动和定时又各发一次，数请求', TRANSPORT);
  check(sent[0]?.url, '/__monitor/events', '看发往哪个地址', TRANSPORT);
  check(positions(sent[0]!.reports), range(0, 8), '看第一批', TRANSPORT);
  errors(monitor, 1, 3);
  // 先攒一下再报的写法也算对
  await vi.advanceTimersByTimeAsync(1100);
  check(last(), [40, 3], '8 条正在发、32 个操作在等，又出了两个错，看没确认的和丢弃的', TRANSPORT);
  await drain(6);
  const first = await settle();
  const isError = (report: Report) => report.kind === 'error';
  check(first.filter(isError).length, 2, '全部发完，数收到的错误', TRANSPORT);
  check(
    positions(first.filter((report) => !isError(report))),
    range(0, 38),
    '全部发完，看收到的是哪几个操作',
    TRANSPORT,
  );
  const told = (list: Report[]) => list.reduce((sum, report) => sum + (report.dropped ?? 0), 0);
  check(told(first), 3, '前后丢了 3 条，把各条的 dropped 加起来', TRANSPORT);

  errors(monitor, 100, 141);
  await vi.advanceTimersByTimeAsync(1100);
  check(last(), [40, 4], '连着出 41 个不同的错，看没确认的和丢弃的', TRANSPORT);
  await drain(6);
  const kept = (await settle()).filter(isError).map((report) => report.error?.frames[0]);
  check(
    kept.includes('/assets/a-D3fG8hJk.js:1:140'),
    false,
    '最后来的第 41 个错误，是否收到',
    TRANSPORT,
  );
});

requirement('发送失败时退避后重发同一批，断网时等着，被拒收或试满三次就丢弃', async () => {
  const replies = [
    () => Promise.reject(new TypeError('Failed to fetch')),
    () => Promise.resolve(ok(429)),
    () => Promise.resolve(ok()),
    () => Promise.resolve(ok(400)),
    ...[1, 2, 3].map(() => () => Promise.resolve(ok(503))),
  ];
  const times: number[] = [];
  const states: { pending: number; dropped: number }[] = [];
  const { monitor, sent, requests, settle } = start(
    { onChange: (state) => states.push(state) },
    () => {
      times.push(Date.now());
      return (replies.shift() ?? (() => Promise.resolve(ok())))();
    },
  );
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  undo.push(() => process.off('unhandledRejection', onUnhandled));

  actions(monitor, 0, 1);
  await monitor.flush();
  check(sent.length, 1, '连不上时发送，数请求', TRANSPORT);
  check(
    [requests[0]?.credentials, requests[0]?.referrerPolicy],
    ['omit', 'no-referrer'],
    '看请求的 credentials 和 referrerPolicy，Cookie 和来源页地址不能带出去',
    TRANSPORT,
  );
  actions(monitor, 1, 2);
  await monitor.flush();
  await vi.advanceTimersByTimeAsync(1000);
  check(sent.length, 1, '失败后一秒内又手动发送，数请求', TRANSPORT);
  await vi.advanceTimersByTimeAsync(6000);
  check(
    sent.slice(0, 3).map((batch) => batch.reports.map((report) => report.id).join()),
    Array<string>(3).fill(sent[0]!.reports[0]!.id),
    '连不上、429、成功三次请求，看每次带的编号',
    TRANSPORT,
  );
  const [start0 = 0, start1 = 0, start2 = 0] = times;
  check(
    start2 - start1 > (start1 - start0) * 1.5,
    true,
    `两次重发各等了 ${start1 - start0} 和 ${start2 - start1} 毫秒，第二次是否明显更久`,
    TRANSPORT,
  );
  check(positions(sent[3]?.reports ?? []), [1], '重发成功后，看下一批', TRANSPORT);
  check(states.at(-1)?.dropped, 1, '下一批被 400 拒收，数丢弃的条数', TRANSPORT);
  actions(monitor, 2, 3);
  const all = await settle();
  check(sent.length, 7, '一直返回 503，数一共发了几次请求', TRANSPORT);
  check(states.at(-1)?.dropped, 2, '试满三次后，数丢弃的条数', TRANSPORT);
  check(states.at(-1)?.pending, 0, '试满三次后，数还没确认的条数', TRANSPORT);
  check(
    all.filter((report) => report.kind === 'error').length + unhandled.length,
    0,
    '数上报失败引出的新错误',
    TRANSPORT,
  );

  // 断网半分钟，浏览器知道自己断网了
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  let connected = false;
  const away = start({}, () =>
    connected ? Promise.resolve(ok()) : Promise.reject(new TypeError('Failed to fetch')),
  );
  errors(away.monitor, 1, 2);
  await vi.advanceTimersByTimeAsync(30_000);
  const tried = away.sent.length;
  online.mockReturnValue(true);
  connected = true;
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(5000);
  check(
    idsOf(away.sent.slice(tried)).size,
    1,
    '断网时出错，30 秒后恢复，5 秒内数收到的错误',
    TRANSPORT,
  );

  // 接收端收了请求却一直不回应
  const stuck = start({}, () => {
    const signal = stuck.sent.at(-1)?.signal;
    return new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('超时')));
    });
  });
  actions(stuck.monitor, 0, 1);
  await vi.advanceTimersByTimeAsync(15_000);
  check(stuck.sent.length > 1, true, '请求一直没有回应，15 秒内是否重发过', TRANSPORT);
});

requirement('页面隐藏时把剩下的都发出去，没送到的切回来接着发', async () => {
  const { monitor, sent, reports } = start({}, () => new Promise(() => {}));
  actions(monitor, 0, 8);
  void monitor.flush();
  await vi.advanceTimersByTimeAsync(0);
  actions(monitor, 8, 18);
  for (let index = 0; index < 3; index += 1) errors(monitor, 1, 2);
  hidePage();
  const all = await reports();
  check(
    new Set(positions(all.filter((report) => report.kind === 'action'))).size,
    18,
    '8 条正在发、10 条在等，切走页面，数一共发出了几条操作',
    TRANSPORT,
  );
  check(
    all.filter((report) => report.kind === 'error').reduce((sum, report) => sum + report.count, 0),
    3,
    '同一处刚出错 3 次就切走页面，把各条的次数加起来',
    TRANSPORT,
  );
  check(
    sent.slice(1).every((batch) => batch.keepalive),
    true,
    '切走页面时的请求，关掉页面后能不能继续（keepalive）',
    TRANSPORT,
  );
  check(sent[1]?.reports[0]?.kind, 'error', '切走页面时，最先发出的是哪一类', TRANSPORT);
  check(
    Math.max(...sent.map((batch) => batch.reports.length)) <= 8,
    true,
    '每批不超过八条',
    TRANSPORT,
  );
  hidePage('visible');

  // 每条错误带着 20 步操作，40 条约 100 KB
  const full = start({ rates: { action: 1, metric: 0 } }, () => new Promise(() => {}));
  for (let index = 0; index < 20; index += 1) {
    full.monitor.record('reply_finished', {
      first: 12345,
      duration: 12345,
      stalls: 12,
      speed: 123,
      outcome: 'interrupted',
    });
  }
  errors(full.monitor, 1, 9);
  void full.monitor.flush();
  await vi.advanceTimersByTimeAsync(0);
  errors(full.monitor, 9, 60);
  hidePage();
  const bytes = full.sent.map((batch) => new Blob([JSON.stringify(batch.reports)]).size);
  const total = bytes.reduce((sum, size) => sum + size, 0);
  if (total > 64 * 1024) {
    unmet(
      '一批正在发，切走页面又发了几批，把没发完的正文加起来（字节）',
      '不超过 65536，浏览器只给整个页面这么多',
      String(total),
      TRANSPORT,
    );
  }
  check(full.sent.length > 1, true, '还有空位时，是否把等着的错误发出去', TRANSPORT);
  hidePage('visible');

  // 切走时接收端正好出故障，切回来时恢复了
  const states: { pending: number; dropped: number }[] = [];
  let broken = true;
  const back = start({ onChange: (state) => states.push(state) }, () =>
    Promise.resolve(ok(broken ? 503 : 200)),
  );
  errors(back.monitor, 1, 3);
  hidePage();
  await vi.advanceTimersByTimeAsync(300);
  check(
    [states.at(-1)?.pending, states.at(-1)?.dropped],
    [2, 0],
    '切走时发出的两个错误得到 503，看没确认的和丢弃的',
    TRANSPORT,
  );
  const tried = back.sent.length;
  broken = false;
  hidePage('visible');
  await vi.advanceTimersByTimeAsync(5000);
  check(
    idsOf(back.sent.slice(tried)).size,
    2,
    '切回来以后接收端恢复，5 秒内数收到的错误',
    TRANSPORT,
  );
  check(states.at(-1)?.pending, 0, '收到以后，数还没确认的条数', TRANSPORT);

  // 切走时接收端收了请求却不回应
  let silent = true;
  const hung = start({ onChange: (state) => states.push(state) }, () => {
    const signal = hung.sent.at(-1)?.signal;
    if (!silent) return Promise.resolve(ok());
    return new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('超时')));
    });
  });
  errors(hung.monitor, 1, 3);
  hidePage();
  await vi.advanceTimersByTimeAsync(300);
  const asked = hung.sent.length;
  silent = false;
  hidePage('visible');
  await vi.advanceTimersByTimeAsync(15_000);
  check(
    idsOf(hung.sent.slice(asked)).size,
    2,
    '切走时发出的两个错误一直没有回应，切回来 15 秒内数重发的错误',
    TRANSPORT,
  );

  // 切走时整批被拒收
  const refused = start({ onChange: (state) => states.push(state) }, () =>
    Promise.resolve(ok(400)),
  );
  errors(refused.monitor, 1, 3);
  hidePage();
  await vi.advanceTimersByTimeAsync(300);
  hidePage('visible');
  await vi.advanceTimersByTimeAsync(15_000);
  check(
    [states.at(-1)?.pending, states.at(-1)?.dropped],
    [0, 2],
    '切走时发出的两个错误被 400 拒收，看没确认的和丢弃的',
    TRANSPORT,
  );
});

requirement('停止监控后不再采集和发送，不留下监听和计时器', async () => {
  const targets = [window, document];
  const added = targets.map((item) => vi.spyOn(item, 'addEventListener'));
  const removed = targets.map((item) => vi.spyOn(item, 'removeEventListener'));
  /** 还开着的监听。用 signal 一起取消的也算取消了 */
  const listening = () =>
    added.flatMap((spy, index) =>
      spy.mock.calls
        .filter(([type, listener, options]) => {
          if (typeof options === 'object' && options.signal?.aborted) return false;
          return !removed[index]!.mock.calls.some(
            (call) => call[0] === type && call[1] === listener,
          );
        })
        .map(([type]) => type),
    );
  const { monitor, sent } = start({}, () => Promise.resolve(ok(503)));
  actions(monitor, 0, 1);
  monitor.reportError(errorAt(new Error('x'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:1`));
  await monitor.flush();
  const before = sent.length;
  check(before > 0, true, '停止之前先报一个错误，是否发出', TRANSPORT);
  monitor.dispose();
  // AbortSignal.timeout 的计时器取消不了，不算
  const timers = vi.getTimerCount() - nativeTimeouts.size;
  check(timers, 0, '等待重发时停止监控，数还排着的计时器', TRANSPORT);
  check(listening(), [], '停止监控后，看还开着哪些监听', MONITOR);
  window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
  actions(monitor, 1, 2);
  hidePage();
  await vi.advanceTimersByTimeAsync(30_000);
  check(sent.length, before, '停止监控后又出错、又操作、又切走页面，数请求', TRANSPORT);
});

// ---- 第 4 步：指标和抽样 ----

requirement('一次回答的首字时间、停顿次数、速度和结束方式算得对', () => {
  let clock = 1000;
  const wait = (ms: number) => (clock += ms);
  const meter = createStreamMeter(() => clock);
  wait(300);
  meter.chunk('');
  wait(2900);
  meter.chunk('国内差旅');
  wait(500);
  meter.chunk('住宿');
  wait(2600);
  meter.chunk('每晚上限');
  wait(900);
  meter.chunk('六百五十元');
  wait(100);
  const stats = meter.end('completed');
  check(stats?.first, 3200, '先来一个空片段，3.2 秒时来第一个字，看首字时间', METER);
  check(stats?.stalls, 1, '首字之前等了 3.2 秒，中间停了 2.6 秒，数停顿', METER);
  check(stats?.speed, 4, '从第一个字到最后一个字 4 秒，共 15 个字，看每秒几个字', METER);
  check(stats?.duration, 7300, '看总用时', METER);
  check(stats?.outcome, 'completed', '看结束方式', METER);
  check(meter.end('interrupted'), undefined, '已经结束又结束一次，看返回', METER);

  const silent = createStreamMeter(() => clock);
  wait(5000);
  const gone = silent.end('cancelled');
  check(
    { ...gone, first: gone?.first },
    { duration: 5000, stalls: 0, speed: 0, outcome: 'cancelled', first: undefined },
    '等了 5 秒一个字都没有，用户取消，看结果',
    METER,
  );
  const broken = createStreamMeter(() => clock);
  wait(400);
  broken.chunk('国内');
  wait(3000);
  check(broken.end('interrupted')?.stalls, 1, '来了两个字，3 秒没有动静后断开，数停顿', METER);
});

requirement('行为和性能按访问抽样并写明抽样率，错误全部上报', async () => {
  let kept = 0;
  for (let index = 0; index < 200; index += 1) {
    const visitId = `visit-${index}`;
    const { monitor, reports } = start({
      context: () => ({ ...context, visitId }),
      rates: { action: 0.25, metric: 0.25 },
    });
    monitor.record('run_opened');
    monitor.record('citation_opened', { position: 1 });
    monitor.record('page_vitals', { lcp: 900 });
    monitor.reportError(errorAt(new Error('x'), `${ORIGIN}/assets/a-D3fG8hJk.js:1:1`));
    hidePage();
    const all = await reports();
    monitor.dispose();
    const [error, ...rest] = [...all].sort((left) => (left.kind === 'error' ? -1 : 1));
    check([error?.kind, error?.rate], ['error', 1], `第 ${index} 次访问出错，看上报`, SAMPLING);
    check(error?.trail?.length, 3, `第 ${index} 次访问出错，数带上的操作`, SAMPLING);
    if (rest.length !== 0 && rest.length !== 3) {
      unmet('同一次访问的三个事件', '要么都报，要么都不报', `报了 ${rest.length} 个`, SAMPLING);
    }
    check(
      rest.every((report) => report.rate === 0.25),
      true,
      '抽样率 0.25，看每条写的抽样率',
      SAMPLING,
    );
    if (rest.length === 3) kept += 1;
  }
  if (kept < 25 || kept > 80) {
    unmet('抽样率 0.25，200 次访问', '抽中 50 次左右', `抽中 ${kept} 次`, SAMPLING);
  }
});
