// 判题自己组装服务：日志写进内存、span 收进内存、时钟是假的，数据库和模型照常用 fakes.ts 里的。
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace';
import type { FastifyInstance } from 'fastify';
import type * as AgentMetricsModule from '../solution/src/agent-metrics.ts';
import type * as AppModule from '../solution/src/app.ts';
import type * as FakesModule from '../solution/src/fakes.ts';
import type * as LoggerModule from '../solution/src/logger.ts';
import type * as MetricsModule from '../solution/src/metrics.ts';
import type * as TracingModule from '../solution/src/tracing.ts';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export function targetFile(name: string): string {
  return join(target, 'src', name);
}

/** 要求没满足时，按「说明、期望、实际」三段抛出，判题输出会分开显示。 */
export function check(ok: boolean, message: string, expected: string, actual: string): void {
  if (!ok) throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

/** 一条要求里有几项检查时，把没满足的逐项列出来 */
export function checkAll(problems: string[], expected: string): void {
  if (problems.length > 0) {
    throw new Error(
      `有 ${problems.length} 处不对：\n${problems.map((p) => `  · ${p}`).join('\n')}\n期望：${expected}\n实际：见上面逐项列出的问题`,
    );
  }
}

// 每次判题随机生成：只用来检查日志里有没有出现它们
export const MODEL_KEY = `model-${randomBytes(8).toString('hex')}`;
export const TOOL_TOKEN = `tool-${randomBytes(8).toString('hex')}`;
export const SECRET_TEXT = '我的银行卡尾号是 4821';

/** 密钥 → 用户编号；判题用的用户一共 8 个 */
export const USERS = Array.from({ length: 8 }, (_, i) => ({ key: `key-${i}`, id: `usr_${i}` }));

export const load = {
  app: () => import(targetFile('app.ts')) as Promise<typeof AppModule>,
  fakes: () => import(targetFile('fakes.ts')) as Promise<typeof FakesModule>,
  logger: () => import(targetFile('logger.ts')) as Promise<typeof LoggerModule>,
  metrics: () => import(targetFile('metrics.ts')) as Promise<typeof MetricsModule>,
  agentMetrics: () => import(targetFile('agent-metrics.ts')) as Promise<typeof AgentMetricsModule>,
  tracing: () => import(targetFile('tracing.ts')) as Promise<typeof TracingModule>,
};

// region tool-server
export interface ToolServer {
  url: string;
  /** 收到的每个请求的请求头 */
  requests: IncomingHttpHeaders[];
  fail: boolean;
  close(): Promise<void>;
}

/** 真的起一个 HTTP 服务当下游的工具服务：看 traceparent 有没有传过来 */
export async function startToolServer(): Promise<ToolServer> {
  const requests: IncomingHttpHeaders[] = [];
  const state = { fail: false };
  const server = createServer((req, res) => {
    requests.push(req.headers);
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      if (state.fail) {
        res.writeHead(500).end('{"error":"boom"}');
        return;
      }
      const { input } = JSON.parse(body) as { input: string };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ result: `找到 3 条和「${input}」有关的资料` }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    get fail() {
      return state.fail;
    },
    set fail(value: boolean) {
      state.fail = value;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
// endregion tool-server

// region harness
export type LogLine = Record<string, unknown> & { msg?: string; reqId?: string };

export interface Harness {
  app: FastifyInstance;
  db: FakesModule.Db;
  exporter: InMemorySpanExporter;
  registry: MetricsModule.Registry;
  tool: ToolServer;
  clock: { now: number };
  /** 写出的每一行日志原文 */
  lines: string[];
  /** 「在某一步停住」：返回的 Promise 不结束，那一步就一直等着 */
  pause: { step?: string; hook?: () => Promise<void> };
  reply(
    options: ReplyOptions,
  ): Promise<{ status: number; body: string; headers: Record<string, unknown> }>;
  close(): Promise<void>;
}

export interface ReplyOptions {
  session: string;
  user?: number;
  content?: string;
  requestId?: string;
  traceparent?: string;
}

export async function createHarness({ failSessions = [] as string[] } = {}): Promise<Harness> {
  const [{ buildApp }, fakes, { createLogger }, { createRegistry }, agent, { createTracing }] =
    await Promise.all([
      load.app(),
      load.fakes(),
      load.logger(),
      load.metrics(),
      load.agentMetrics(),
      load.tracing(),
    ]);
  const lines: string[] = [];
  const logger = createLogger({
    stream: { write: (line: string) => void lines.push(line) },
    level: 'debug',
  });
  const exporter = new InMemorySpanExporter();
  const tracing = createTracing({ exporter });
  const registry = createRegistry();
  const clock = { now: 0 };
  const metrics = agent.createAgentMetrics(registry, () => clock.now);
  const pause: Harness['pause'] = {};
  // 假时钟：等多久就把时钟往前拨多久，不真的等
  const sleep: FakesModule.Sleep = async (ms, step) => {
    if (pause.step === step && pause.hook !== undefined) await pause.hook();
    clock.now += ms;
  };
  const tool = await startToolServer();
  const db = fakes.createFakeDb({
    log: logger,
    sleep,
    queryMs: 30,
    fail: (id) => failSessions.includes(id),
  });
  const model = fakes.createFakeModel({
    log: logger,
    sleep,
    apiKey: MODEL_KEY,
    planMs: 50,
    firstTokenMs: 120,
    chunkMs: 100,
  });
  const tools = fakes.createToolClient({
    log: logger,
    baseUrl: tool.url,
    token: TOOL_TOKEN,
    injectHeaders: (headers) => tracing.injectHeaders(headers),
  });
  const app = buildApp({
    logger,
    tracing,
    registry,
    metrics,
    db,
    model,
    tools,
    apiKeys: new Map(USERS.map(({ key, id }) => [key, id])),
  });
  await app.ready();
  return {
    app,
    db,
    exporter,
    registry,
    tool,
    clock,
    lines,
    pause,
    async reply({ session, user = 0, content = '今天的天气', requestId, traceparent }) {
      const headers: Record<string, string> = { authorization: `Bearer ${USERS[user]!.key}` };
      if (requestId !== undefined) headers['x-request-id'] = requestId;
      if (traceparent !== undefined) headers['traceparent'] = traceparent;
      const response = await app.inject({
        method: 'POST',
        url: `/api/sessions/${session}/reply`,
        headers,
        payload: { content },
      });
      return { status: response.statusCode, body: response.body, headers: response.headers };
    },
    async close() {
      await app.close();
      await tool.close();
      await tracing.shutdown();
    },
  };
}
// endregion harness

// region helpers
/** 把每一行解析成对象；解析不了的行原样记下来 */
export function parseLines(lines: string[]): { parsed: LogLine[]; broken: string[] } {
  const parsed: LogLine[] = [];
  const broken: string[] = [];
  for (const line of lines) {
    try {
      const value: unknown = JSON.parse(line);
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        parsed.push(value as LogLine);
      } else broken.push(line);
    } catch {
      broken.push(line);
    }
  }
  return { parsed, broken };
}

/** 一段 SSE 里所有 delta 的文字拼起来 */
export function deltaText(body: string): string {
  return [...body.matchAll(/^event: delta\ndata: (.*)$/gm)]
    .map((match) => (JSON.parse(match[1]!) as { text: string }).text)
    .join('');
}

export const parentOf = (span: ReadableSpan): string | undefined => span.parentSpanContext?.spanId;

export function describeSpans(spans: readonly ReadableSpan[]): string {
  if (spans.length === 0) return '没有记录到任何 span';
  return spans.map((span) => span.name).join('、');
}

/** 等 promise，最多等 ms 毫秒；超时返回 false */
export async function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true as const), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** 一个开关：open() 之前，wait() 一直等着 */
export function gate(): { wait(): Promise<void>; open(): void; reached: Promise<void> } {
  let open!: () => void;
  let reached!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const reachedPromise = new Promise<void>((resolve) => (reached = resolve));
  return {
    wait() {
      reached();
      return opened;
    },
    open,
    reached: reachedPromise,
  };
}
// endregion helpers

// region prometheus
export interface Sample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

/** 解析 Prometheus 文本格式里的样本行；HELP、TYPE 另外返回 */
export function parseMetrics(text: string): {
  samples: Sample[];
  types: Map<string, string>;
  broken: string[];
  order: string[];
} {
  const samples: Sample[] = [];
  const types = new Map<string, string>();
  const broken: string[] = [];
  const order: string[] = []; // 每一行属于哪个指标，按出现顺序
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const type = /^# TYPE (\S+) (\S+)$/.exec(line);
    if (type) {
      types.set(type[1]!, type[2]!);
      order.push(`TYPE ${type[1]!}`);
      continue;
    }
    if (line.startsWith('#')) continue;
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(.*)\})? (\S+)$/.exec(line);
    if (!match) {
      broken.push(line);
      continue;
    }
    const labels: Record<string, string> = {};
    const body = match[3] ?? '';
    const pair = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"\s*,?/gy;
    let consumed = 0;
    for (let m = pair.exec(body); m !== null; m = pair.exec(body)) {
      labels[m[1]!] = m[2]!.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
      consumed = pair.lastIndex;
    }
    if (consumed !== body.length) {
      broken.push(line);
      continue;
    }
    const raw = match[4]!;
    const value = raw === '+Inf' ? Infinity : raw === '-Inf' ? -Infinity : Number(raw);
    samples.push({ name: match[1]!, labels, value });
    order.push(match[1]!);
  }
  return { samples, types, broken, order };
}

/** 找名字相同、且包含给定标签的样本 */
export function pick(
  samples: Sample[],
  name: string,
  labels: Record<string, string> = {},
): Sample[] {
  return samples.filter(
    (s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels[k] === v),
  );
}

export const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
// endregion prometheus
