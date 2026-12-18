import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test, vi } from 'vitest';
import type * as Gateway from '../solution/src/index.ts';
import type * as Options from '../solution/src/options.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { gatewayOptions, policyOptions, networkName, volumeName } = (await import(
  join(target, 'src', 'options.ts')
)) as typeof Options;
const { relay } = (await import(join(target, 'src', 'index.ts'))) as typeof Gateway;

const run = 'mll-b7-02-dfedcad12345';
const origin = 'http://policy:8000';
const key = 'library=travel&id=expense-policy&version=2';

function request(path: string): URL {
  return new URL(path, 'http://gateway');
}

async function responseData(response: Response): Promise<unknown> {
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function waitForUpstream(delay: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);

    function onAbort() {
      clearTimeout(timer);
      const reason: unknown = signal.reason;
      reject(reason instanceof Error ? reason : new Error('上游请求被取消', { cause: reason }));
    }

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function display(value: unknown): string {
  if (value === undefined) return '未配置或未返回';
  try {
    return inspect(value instanceof Error ? value.message : value, {
      breakLength: Infinity,
      compact: true,
      customInspect: false,
      maxStringLength: 200,
    }).replaceAll('\n', ' ');
  } catch {
    return '无法显示该值';
  }
}

async function verify(
  description: string,
  expected: unknown,
  readActual: () => unknown,
): Promise<void> {
  let actual: unknown;
  let matches: boolean;
  try {
    actual = await readActual();
    matches = isDeepStrictEqual(actual, expected);
  } catch (error) {
    throw new Error(
      `${description}\n期望：${display(expected)}\n实际：执行时抛错（${display(error)}）`,
      { cause: error },
    );
  }
  if (!matches) {
    throw new Error(`${description}\n期望：${display(expected)}\n实际：${display(actual)}`);
  }
}

test('只有网关把容器端口 3000 发布到宿主机回环地址', async () => {
  await verify(
    '在网关的启动选项里配置回环地址和容器端口，制度服务不用发布端口。',
    [{ host: '127.0.0.1', containerPort: 3000 }, undefined],
    () => [gatewayOptions(run).publish, policyOptions(run).publish],
  );
});

test('两个容器加入同一次实验的网络', async () => {
  await verify(
    '启动两个容器时都传入本次创建的网络名。',
    [networkName(run), networkName(run)],
    () => [gatewayOptions(run).network, policyOptions(run).network],
  );
});

test('网关用制度容器的网络别名和容器端口访问上游', async () => {
  await verify(
    '给制度服务配置 policy 网络别名，将网关的 POLICY_ORIGIN 指向该别名的 8000 端口。',
    ['policy', origin],
    () => {
      const configured = gatewayOptions(run).environment?.['POLICY_ORIGIN'];
      const url = typeof configured === 'string' ? URL.parse(configured) : null;
      const destination =
        url?.protocol === 'http:' && !url.username && !url.password ? url.origin : configured;
      return [policyOptions(run).alias, destination];
    },
  );
});

test('网关按契约转发路径、方法和证据键', async () => {
  const queries = [
    { method: 'GET', path: '/evidence', query: key },
    { method: 'GET', path: '/reviews', query: key },
    { method: 'POST', path: '/reviews', query: 'library=finance&id=expense-policy&version=1' },
  ];
  const seen: { origin: string; path: string; query: Record<string, string>; method: string }[] =
    [];
  await verify(
    '用接收的上游地址构造完整 URL，按路由转换路径并保留方法和查询参数。',
    queries.map(({ method, path, query }) => ({
      origin: 'http://isolated-policy:4183',
      path: path === '/evidence' ? '/policies' : path,
      query: Object.fromEntries(new URLSearchParams(query)),
      method,
    })),
    async () => {
      for (const { method, path, query } of queries) {
        await relay(
          method,
          request(`${path}?${query}`),
          'http://isolated-policy:4183',
          (input, init) => {
            const forwarded = new Request(input, init);
            const url = new URL(forwarded.url);
            seen.push({
              origin: url.origin,
              path: url.pathname,
              query: Object.fromEntries(url.searchParams),
              method: forwarded.method,
            });
            return Promise.resolve(Response.json({}));
          },
        );
      }
      return seen;
    },
  );
});

test('制度服务成功时保留实际状态和返回的数据', async () => {
  const review = { library: 'travel', id: 'expense-policy', version: '2', review_count: 13 };
  const policy = { library: 'travel', id: 'expense-policy', version: '2', nightly_limit_cny: 650 };
  const responses = [
    { method: 'GET', path: '/evidence', status: 200, body: policy, action: '回读制度' },
    { method: 'GET', path: '/reviews', status: 200, body: review, action: '回读核对次数' },
    { method: 'POST', path: '/reviews', status: 201, body: review, action: '创建标记' },
  ];
  for (const { method, path, status, body, action } of responses) {
    await verify(`${action}时应透传制度服务实际返回的状态和 JSON。`, [status, body], async () => {
      const result = await relay(method, request(`${path}?${key}`), origin, () =>
        Promise.resolve(Response.json(body, { status })),
      );
      return [result.status, await responseData(result)];
    });
  }
});

test('缺少证据字段或找不到制度版本时保留业务状态和错误码', async () => {
  const failures = [
    {
      query: 'library=travel&id=expense-policy',
      status: 400,
      code: 'INVALID_EVIDENCE_KEY',
      hint: '缺少版本字段时应保留制度服务返回的 400 和错误码。',
    },
    {
      query: 'library=travel&id=expense-policy&version=99',
      status: 404,
      code: 'POLICY_NOT_FOUND',
      hint: '找不到制度版本时应保留制度服务返回的 404 和错误码。',
    },
  ];
  for (const { query, status, code, hint } of failures) {
    const body = { code };
    await verify(hint, [status, body], async () => {
      const result = await relay('GET', request(`/evidence?${query}`), origin, () =>
        Promise.resolve(Response.json(body, { status })),
      );
      return [result.status, await responseData(result)];
    });
  }
});

test('连接失败、上游超时、上游 500 或响应无法解析时返回 502', async () => {
  const unavailable = [502, { code: 'POLICY_UNAVAILABLE' }];
  const failures: { hint: string; send: typeof fetch }[] = [
    {
      hint: '连接失败时捕获请求异常，返回统一的 502。',
      send: () => Promise.reject(new TypeError('连接失败')),
    },
    {
      hint: '上游返回 500 时返回统一的 502。',
      send: () => Promise.resolve(Response.json({ code: 'INTERNAL_ERROR' }, { status: 500 })),
    },
    {
      hint: '读取上游的 JSON 失败时返回统一的 502。',
      send: () => Promise.resolve(new Response('<!doctype html>', { status: 200 })),
    },
  ];
  for (const { hint, send } of failures) {
    await verify(hint, unavailable, async () => {
      const result = await relay('GET', request(`/evidence?${key}`), origin, send);
      return [result.status, await responseData(result)];
    });
  }

  vi.useFakeTimers({ fakeNodeBuiltins: true });
  // Node 自带的超时信号使用内部时钟，让它与模拟上游共用同一虚拟时钟。
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('等待制度服务超时', 'TimeoutError')), delay);
    return controller.signal;
  });

  try {
    const policy = {
      library: 'travel',
      id: 'expense-policy',
      version: '2',
      nightly_limit_cny: 650,
    };
    const payload = new TextEncoder().encode(JSON.stringify(policy));
    const timings = [
      {
        headersDelay: 1000,
        bodyDelay: 1400,
        expected: [200, policy],
        hint: '等响应头和读完响应体共用 2.5 秒。合计 2.4 秒时应保留上游的 200 和 JSON。',
      },
      {
        headersDelay: 1000,
        bodyDelay: 1600,
        expected: unavailable,
        hint: '等响应头和读完响应体共用 2.5 秒。合计 2.6 秒时应停止等待并返回 502。',
      },
      {
        headersDelay: 2600,
        bodyDelay: 100,
        expected: unavailable,
        hint: '响应头超过 2.5 秒还没到达时，应停止等待并返回 502。',
      },
    ];

    for (const { headersDelay, bodyDelay, expected, hint } of timings) {
      const send: typeof fetch = async (input, init) => {
        const { signal } = new Request(input, init);
        await waitForUpstream(headersDelay, signal);
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            await waitForUpstream(bodyDelay, signal);
            controller.enqueue(payload);
            controller.close();
          },
        });
        return new Response(body, { headers: { 'content-type': 'application/json' } });
      };

      await verify(hint, expected, async () => {
        const reply = relay('GET', request(`/evidence?${key}`), origin, send).then(
          async (result) => [result.status, await responseData(result)],
        );
        const settled = Promise.race([
          reply,
          new Promise<void>((resolve) => setTimeout(resolve, 2800)),
        ]);
        const [result] = await Promise.all([settled, vi.advanceTimersByTimeAsync(2800)]);
        return result ?? '等待上游后仍未返回';
      });
    }
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }
});

test('重建制度容器时仍将本次的命名卷挂载到 /data', async () => {
  const otherRun = 'mll-b7-02-fdebcaa12345';
  const mount = { name: volumeName(run), destination: '/data' };
  await verify(
    '从实验标识生成卷名，挂在 Python 实际写 SQLite 的 /data。重建用原标识，另一轮实验用不同标识。',
    [mount, mount, { name: volumeName(otherRun), destination: '/data' }],
    () => [policyOptions(run).volume, policyOptions(run).volume, policyOptions(otherRun).volume],
  );
});
