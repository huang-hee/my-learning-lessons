import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { COLLECT, type Report } from '../solution/src/events';
import type * as MonitorModule from '../solution/src/monitor';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { createMonitor } = (await import(join(target, 'src', 'monitor.ts'))) as typeof MonitorModule;

const response = (status = 200) => new Response(null, { status });
const withoutId = (event: Report) => {
  const fields: Partial<Report> = { ...event };
  delete fields.id;
  return fields;
};
const disposers: Array<() => void> = [];

function normalizeRequest(input: RequestInfo | URL, init?: RequestInit) {
  if (input instanceof Request) {
    const copy = input.clone();
    // 在 Node 中重新构造 Request 会重置来源策略。没有传入选项时直接保留原请求。
    if (!init || Object.values(init).every((value) => value === undefined)) return copy;
    return new Request(copy, init);
  }
  return new Request(new URL(input, window.location.href), init);
}

function fixture(
  send: (request: Request) => Promise<Response> = () => Promise.resolve(response()),
) {
  const requests: Request[] = [];
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const normalized = normalizeRequest(input, init);
    requests.push(normalized);
    return send(normalized);
  });
  const onChange = vi.fn<(state: MonitorModule.MonitorState) => void>();
  const client = createMonitor({ request, onChange });
  disposers.push(() => client.dispose());
  const reads = () =>
    Promise.all(
      requests.map(async (sent) => {
        try {
          const batch: unknown = JSON.parse(await sent.clone().text());
          if (Array.isArray(batch)) return batch as Report[];
        } catch {
          // 给不可读取的请求体使用和其他判题一致的说明。
        }
        throw failure('读取监控请求体', '一批事件的 JSON 数组', '请求体无法解码为数组');
      }),
    );
  async function flush(
    because = '手动发送监控批次',
    expected = '发送器自行处理请求结果，flush 正常结束',
  ) {
    try {
      await client.flush();
    } catch {
      throw failure(because, expected, 'flush 抛出请求异常');
    }
  }
  return { client, flush, request, requests, reads, onChange };
}

function failure(because: string, expected: string, actual: string) {
  return new Error(`发生了什么：${because}\n期望：${expected}\n实际：${actual}`);
}

function check<T>(actual: T, expected: unknown, because: string) {
  try {
    expect(actual).toEqual(expected);
  } catch {
    throw failure(because, JSON.stringify(expected), JSON.stringify(actual) ?? '未取得值');
  }
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('上报只包含白名单事件与允许的字段', async () => {
  const { client, flush, reads, requests } = fixture();
  client.record('unknown@example.invalid', { secret: 'private' });
  client.record('__proto__');
  client.record('workspace_ready', { email: 'private@example.invalid', note: 'Bearer abc' });
  client.record('citation_opened', 'https://example.invalid/private#token');
  client.record('policy_lookup', NaN);
  client.record('policy_lookup', -4);
  await flush();

  const sent = requests[0];
  if (!sent) {
    throw failure(
      '发出第一批上报',
      '向同源接收端发出有效的 POST 请求',
      '没有发出有效请求，检查请求方法、地址和请求体',
    );
  }
  const url = new URL(sent.url);
  check(url.origin, window.location.origin, '上报请求使用同源地址');
  check(url.pathname, COLLECT, '上报请求发往接收端路径');
  check(sent.method, 'POST', '设置批量上报的请求方法');
  check(
    sent.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase(),
    'application/json',
    '声明监控请求体的格式',
  );
  check(sent.credentials, 'omit', '上报指定凭据模式');
  check(sent.referrerPolicy, 'no-referrer', '上报指定来源页策略');
  check(
    (await reads())
      .flat()
      .map(({ id, ...event }) => ({ ...event, hasAnonymousId: /^[0-9a-f-]{36}$/.test(id) })),
    [
      { name: 'workspace_ready', kind: 'log', hasAnonymousId: true },
      { name: 'citation_opened', kind: 'action', hasAnonymousId: true },
    ],
    '传入带私密内容和非法名字的事件',
  );
});

test('队列满时保留旧事件并丢弃新事件', async () => {
  const deferred = Promise.withResolvers<Response>();
  const send = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockReturnValueOnce(deferred.promise)
    .mockResolvedValue(response());
  const { client, flush, onChange, reads, requests } = fixture(send);
  for (let i = 0; i < 40; i += 1) client.record('workspace_ready');
  client.record('citation_opened');
  check(
    onChange.mock.lastCall?.[0],
    { pending: 40, dropped: 1, phase: 'idle' },
    '第 41 条事件入队',
  );
  const sending = flush();
  await vi.advanceTimersByTimeAsync(0);
  check(requests.length, 1, '满队列的首批请求已经发出，仍在等待响应');
  client.record('citation_opened');
  check(
    onChange.mock.lastCall?.[0],
    { pending: 40, dropped: 2, phase: 'sending' },
    '八条正在发送、三十二条待发时再采集一条事件',
  );
  deferred.resolve(response());
  await sending;
  for (let i = 0; i < 4; i += 1) await flush();
  check(
    (await reads()).flat().map((event) => event.name),
    Array<string>(40).fill('workspace_ready'),
    '清空满队列',
  );
});

test('每批最多发送八条并保留批外事件', async () => {
  const { client, flush, reads, request } = fixture();
  for (let i = 0; i < 8; i += 1) client.record('workspace_ready');
  client.record('citation_opened');
  check(request.mock.calls.length, 0, '连续采集九条事件');
  await flush();
  await flush();
  await flush();
  const events = await reads();
  check(
    events.map((batch) => batch.length),
    [8, 1],
    '发送九条事件后再请求发送空队列',
  );
  check(events[1]?.[0]?.name, 'citation_opened', '第一批之外的事件留在队列');
  check(new Set(events.flat().map((event) => event.id)).size, 9, '为九条事件分配独立编号');
});

test('定时发送与手动发送共用同一个在途请求', async () => {
  const deferred = Promise.withResolvers<Response>();
  const { client, reads, request } = fixture(
    vi
      .fn<(request: Request) => Promise<Response>>()
      .mockReturnValueOnce(deferred.promise)
      .mockResolvedValue(response()),
  );
  client.record('workspace_ready');
  await vi.advanceTimersByTimeAsync(1000);
  check(request.mock.calls.length, 1, '等待自动发送');
  client.record('citation_opened');
  void client.flush();
  await vi.advanceTimersByTimeAsync(1000);
  check(request.mock.calls.length, 1, '上一请求还未完成时手动和定时同时发送');
  deferred.resolve(response());
  await vi.advanceTimersByTimeAsync(1000);
  check(
    (await reads()).map((batch) => batch.map(({ name }) => name)),
    [['workspace_ready'], ['citation_opened']],
    '旧批次确认后，发送后来入队的事件',
  );
});

test('网络错误与服务端故障退避后重发同一批', async () => {
  const sender = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(response(503))
    .mockResolvedValue(response());
  const { client, flush, reads, requests, onChange } = fixture(sender);
  client.record('workspace_ready');
  await flush('发送时遇到网络故障', '保留原批次并进入退避，flush 正常结束');
  check(onChange.mock.lastCall?.[0]?.phase, 'retrying', '发送本身抛出网络错误');
  client.record('citation_opened');
  await flush();
  await vi.advanceTimersByTimeAsync(1199);
  check(requests.length, 1, '第一次退避结束前手动和自动发送');
  await vi.advanceTimersByTimeAsync(1);
  await vi.advanceTimersByTimeAsync(2399);
  check(requests.length, 2, '第二次退避结束前等待');
  await vi.advanceTimersByTimeAsync(1);
  const batches = await reads();
  check(batches, [batches[0], batches[0], batches[0]], '网络失败、503 和 200 的三次请求');
  await flush();
  check(
    (await reads())[3]?.map((event) => event.name),
    ['citation_opened'],
    '重试成功后发送新事件',
  );
  client.dispose();

  const timeout = fixture(
    vi
      .fn<(request: Request) => Promise<Response>>()
      .mockImplementationOnce(
        ({ signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('请求已中止', 'AbortError')),
              {
                once: true,
              },
            );
          }),
      )
      .mockResolvedValue(response()),
  );
  for (let i = 0; i < 40; i += 1) timeout.client.record('workspace_ready');
  const firstSend = timeout.flush('在途请求超过三秒', '取消原请求并进入退避，flush 正常结束');
  // 等待微任务派发请求，保持假时钟停在请求超时的起点。
  await vi.advanceTimersByTimeAsync(0);
  const signal = timeout.requests[0]?.signal;
  const [firstBatch] = await timeout.reads();
  check(firstBatch?.length, 8, '从满队列开始发送第一批');
  await vi.advanceTimersByTimeAsync(2999);
  check(signal?.aborted, false, '请求在途 2999 毫秒');
  await vi.advanceTimersByTimeAsync(1);
  check(signal?.aborted, true, '请求到达三秒超时');
  await firstSend;
  check(
    timeout.onChange.mock.lastCall?.[0],
    { pending: 40, dropped: 0, phase: 'retrying' },
    '超时后保留原批和待发记录',
  );
  timeout.client.record('citation_opened');
  check(
    timeout.onChange.mock.lastCall?.[0],
    { pending: 40, dropped: 1, phase: 'retrying' },
    '八条等待重试、三十二条待发时再采集一条事件',
  );
  await vi.advanceTimersByTimeAsync(1199);
  check(timeout.requests.length, 1, '请求超时后的第一次退避尚未结束');
  await vi.advanceTimersByTimeAsync(1);
  check(await timeout.reads(), [firstBatch, firstBatch], '退避结束后重发超时批次并沿用原编号');
  for (let i = 0; i < 4; i += 1) await timeout.flush();
  check(
    (await timeout.reads())
      .slice(1)
      .flat()
      .map((event) => event.name),
    Array<string>(40).fill('workspace_ready'),
    '重试和后续发送保留满队列里的原有事件',
  );
});

test('拒收或重试用尽时丢弃批次，上报失败不会产生异常记录', async () => {
  const sender = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValueOnce(response(400))
    .mockResolvedValue(response(429));
  const { client, flush, requests, reads, onChange } = fixture(sender);
  client.record('workspace_ready');
  await flush();
  await vi.advanceTimersByTimeAsync(5000);
  check(requests.length, 1, '400 后等待定时发送和两轮退避');
  client.record('citation_opened');
  await flush();
  await vi.advanceTimersByTimeAsync(10_000);
  check(
    (await reads()).map((batch) => batch.map((event) => event.name)),
    [['workspace_ready'], ['citation_opened'], ['citation_opened'], ['citation_opened']],
    '400 后发送新一批，新一批始终收到 429',
  );
  check(
    onChange.mock.lastCall?.[0],
    { pending: 0, dropped: 2, phase: 'discarded' },
    '拒收一条并耗尽另一条的重试预算',
  );
});

test('浏览器异常只记录类别，不发送错误详情', async () => {
  const { flush, reads } = fixture();
  window.dispatchEvent(new Event('error'));
  window.dispatchEvent(
    new ErrorEvent('error', { message: 'private@example.invalid', filename: '/secret' }),
  );
  const rejection = new Event('unhandledrejection', { cancelable: true });
  Object.defineProperty(rejection, 'reason', { value: new Error('private query') });
  check(window.dispatchEvent(rejection), true, '采集未处理拒绝时保留浏览器的默认报告');
  await flush();
  check(
    (await reads()).flat().map(withoutId),
    [
      { name: 'runtime_error', kind: 'error' },
      { name: 'promise_rejection', kind: 'error' },
    ],
    '派发资源错误、脚本错误和未处理拒绝',
  );
});

type ObservedEntry = Pick<PerformanceEntry, 'name' | 'duration' | 'entryType'>;

function fakeObserver() {
  const observers = new Set<Stub>();
  const disconnect = vi.fn();
  class Stub {
    static supportedEntryTypes = ['mark', 'measure'];
    private types = new Set<string>();
    private readonly callback: PerformanceObserverCallback;

    constructor(callback: PerformanceObserverCallback) {
      this.callback = callback;
      observers.add(this);
    }

    observe({ type, entryTypes }: PerformanceObserverInit) {
      if (type && !entryTypes) this.types.add(type);
      if (entryTypes && !type) this.types = new Set(entryTypes);
    }

    disconnect() {
      disconnect();
      this.types.clear();
    }

    emit(entries: ObservedEntry[]) {
      const matching = entries.filter((entry) => this.types.has(entry.entryType));
      if (!matching.length) return;
      const list = {
        getEntries: () => matching,
        getEntriesByName: (name: string, type?: string) =>
          matching.filter((entry) => entry.name === name && (!type || type === entry.entryType)),
        getEntriesByType: (type: string) => matching.filter((entry) => entry.entryType === type),
      };
      this.callback(list as PerformanceObserverEntryList, this as unknown as PerformanceObserver);
    }
  }
  vi.stubGlobal('PerformanceObserver', Stub);
  return {
    disconnect,
    emit(entries: ObservedEntry[]) {
      for (const observer of observers) observer.emit(entries);
    },
  };
}

test('只采集指定测量项并限制耗时精度与上限', async () => {
  const observer = fakeObserver();
  const { flush, reads } = fixture();
  observer.emit([
    { name: 'private_query', duration: 3.6, entryType: 'measure' },
    { name: 'policy_lookup', duration: 0, entryType: 'mark' },
    { name: 'policy_lookup', duration: 38.4, entryType: 'measure' },
    { name: 'policy_lookup', duration: 81_647, entryType: 'measure' },
  ]);
  await flush();
  check(
    (await reads()).flat().map(withoutId),
    [
      { name: 'policy_lookup', kind: 'performance', durationMs: 40 },
      { name: 'policy_lookup', kind: 'performance', durationMs: 60_000 },
    ],
    '产生其他测量名、同名但非测量的标记、合法耗时和超长耗时',
  );
});

function trackBrowserListeners() {
  const added = vi.spyOn(window, 'addEventListener');
  const removed = vi.spyOn(window, 'removeEventListener');
  const captures = (options?: boolean | EventListenerOptions) =>
    typeof options === 'boolean' ? options : (options?.capture ?? false);
  const active = () =>
    Array.from(
      new Set(
        added.mock.calls
          .filter(([type, callback, options]) => {
            if (type !== 'error' && type !== 'unhandledrejection') return false;
            if (typeof options === 'object' && options.signal?.aborted) return false;
            return !removed.mock.calls.some(
              ([removedType, removedCallback, removedOptions]) =>
                removedType === type &&
                removedCallback === callback &&
                captures(removedOptions) === captures(options),
            );
          })
          .map(([type]) => type),
      ),
    ).sort();
  return {
    active,
    reset() {
      added.mockClear();
      removed.mockClear();
    },
  };
}

test('销毁取消上报、定时器与浏览器监听', async () => {
  const observer = fakeObserver();
  const listeners = trackBrowserListeners();
  const sender = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValueOnce(response(503))
    .mockImplementation(() => Promise.withResolvers<Response>().promise);
  const first = fixture(sender);
  first.client.record('workspace_ready');
  await first.flush();
  check(listeners.active(), ['error', 'unhandledrejection'], '启动采集后注册浏览器异常监听');
  first.client.dispose();
  check(listeners.active(), [], '销毁等待重试的采集器后注销浏览器异常监听');
  await vi.advanceTimersByTimeAsync(10_000);
  check(sender.mock.calls.length, 1, '进入退避后销毁，等待下一次计划发送');
  listeners.reset();
  const second = fixture(sender);
  check(listeners.active(), ['error', 'unhandledrejection'], '重新启动采集后注册浏览器异常监听');
  second.client.record('workspace_ready');
  void second.flush();
  await vi.advanceTimersByTimeAsync(0);
  check(second.requests.length, 1, '销毁前已经发出请求，仍在等待响应');
  second.client.dispose();
  check(listeners.active(), [], '销毁仍在发送的采集器后注销浏览器异常监听');
  const changed = second.onChange.mock.calls.length;
  window.dispatchEvent(new ErrorEvent('error', { message: 'private' }));
  observer.emit([{ name: 'policy_lookup', duration: 32, entryType: 'measure' }]);
  second.client.record('workspace_ready');
  await vi.advanceTimersByTimeAsync(10_000);
  check(second.requests[0]?.signal.aborted, true, '在途请求随销毁中断');
  check(observer.disconnect.mock.calls.length, 2, '两个采集器各停止一个性能观察器');
  check(second.onChange.mock.calls.length, changed, '销毁后再派发事件、点击操作和推进时钟');
  check(vi.getTimerCount(), 0, '销毁后没有遗留间隔、退避和请求超时计时器');
});
