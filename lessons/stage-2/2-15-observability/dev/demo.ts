// 2.15 示例：用你的 logger、tracing、metrics 跑「接口 → 数据库 → 模型 → 工具」的示例服务。
// pnpm lesson demo 2.15 运行参考答案；加 --mine 运行 workspace 里自己的代码。
// 工具在另一个服务里（本机 5471 端口），它也记 span：traceparent 传过去了，两边的 span 就连成一棵树。

import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { context, propagation, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import type * as AgentMetricsModule from '../solution/src/agent-metrics.ts';
import type * as AppModule from '../solution/src/app.ts';
import type * as FakesModule from '../solution/src/fakes.ts';
import type * as LoggerModule from '../solution/src/logger.ts';
import type * as LoopModule from '../solution/src/loop-monitor.ts';
import type * as MetricsModule from '../solution/src/metrics.ts';
import type * as TracingModule from '../solution/src/tracing.ts';
import { renderTree } from './span-tree.ts';

const TOOL_PORT = 5471;
const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));
const load = <T>(name: string) => import(join(target, 'src', name)) as Promise<T>;
const [{ buildApp }, fakes, { createLogger }, { createRegistry }, agent, tracingModule, loop] =
  await Promise.all([
    load<typeof AppModule>('app.ts'),
    load<typeof FakesModule>('fakes.ts'),
    load<typeof LoggerModule>('logger.ts'),
    load<typeof MetricsModule>('metrics.ts'),
    load<typeof AgentMetricsModule>('agent-metrics.ts'),
    load<typeof TracingModule>('tracing.ts'),
    load<typeof LoopModule>('loop-monitor.ts'),
  ]);

// 日志先收进内存，每一幕挑几行打出来
const lines: string[] = [];
const logger = createLogger({
  stream: { write: (line: string) => void lines.push(line) },
  level: 'debug',
});
const exporter = new InMemorySpanExporter();
const tracing = tracingModule.createTracing({ exporter });
const registry = createRegistry();
const metrics = agent.createAgentMetrics(registry);
const loopMonitor = loop.createLoopMonitor({ thresholdMs: 100 });

// region tool-service
// 另一个服务：工具服务。它自己有一个 TracerProvider，从请求头里读出 traceparent，把自己的 span 接上去
const toolProvider = new TracerProvider({
  spanProcessors: [new SimpleSpanProcessor({ exporter })],
});
const toolTracer = toolProvider.getTracer('tool-service');
const toolState = { fail: false, delayMs: 300 };
const toolServer = createServer((req, res) => {
  const parent = propagation.extract(context.active(), req.headers);
  const span = toolTracer.startSpan(
    '工具服务 POST /tools/search',
    { kind: SpanKind.SERVER },
    parent,
  );
  req.resume();
  req.on('end', () => {
    void sleep(toolState.delayMs).then(() => {
      if (toolState.fail) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: '搜索后端超时' });
        res.writeHead(500).end();
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result: '找到 3 条相关资料' }));
      }
      span.end();
    });
  });
});
await new Promise<void>((resolve, reject) => {
  toolServer.once('error', reject).listen(TOOL_PORT, '127.0.0.1', resolve);
}).catch((error: NodeJS.ErrnoException) => {
  console.error(
    `工具服务没能在 ${TOOL_PORT} 端口启动（${error.code ?? error.message}），先关掉占用这个端口的程序`,
  );
  process.exit(1);
});
// endregion tool-service

const db = fakes.createFakeDb({ log: logger, queryMs: 20 });
const model = fakes.createFakeModel({
  log: logger,
  apiKey: 'sk-demo-123456',
  planMs: 80,
  firstTokenMs: 150,
  chunkMs: 120,
});
const tools = fakes.createToolClient({
  log: logger,
  baseUrl: `http://127.0.0.1:${TOOL_PORT}`,
  token: 'tool-token-abcdef',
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
  apiKeys: new Map([['demo-key', 'usr_demo']]),
  loopMonitor,
});
await app.ready();

async function reply(session: string, requestId?: string) {
  const headers: Record<string, string> = { authorization: 'Bearer demo-key' };
  if (requestId !== undefined) headers['x-request-id'] = requestId;
  return app.inject({
    method: 'POST',
    url: `/api/sessions/${session}/reply`,
    headers,
    payload: { content: '明天适合去爬山吗' },
  });
}

/** 刚结束的这一批 span 画成树；每条 trace 一棵 */
function printTrees(spans: readonly ReadableSpan[]) {
  const traces = new Map<string, ReadableSpan[]>();
  for (const span of spans) {
    const id = span.spanContext().traceId;
    traces.set(id, [...(traces.get(id) ?? []), span]);
  }
  if (traces.size === 0) console.log('  （没有记录到 span：tracing.ts 还没写好）');
  for (const [id, list] of traces) {
    console.log(`  trace ${id.slice(0, 8)}…`);
    for (const line of renderTree(list)) console.log(`  ${line}`);
  }
}

console.log('第一幕：一次请求的链路，哪一步慢一眼就能看出来');
await reply('ses_demo1');
printTrees(exporter.getFinishedSpans());

console.log('\n第二幕：两个请求同时进来，深层代码写的日志也各带各的 reqId；密钥和正文被遮住');
exporter.reset();
lines.length = 0;
await Promise.all([reply('ses_a', 'req-a'), reply('ses_b', 'req-b')]);
for (const line of lines) {
  const entry = JSON.parse(line) as Record<string, unknown>;
  if (!['读取历史消息', '调用工具', '回复完成'].includes(String(entry['msg']))) continue;
  const detail =
    entry['msg'] === '调用工具'
      ? `authorization=${JSON.stringify((entry['tool'] as { headers: Record<string, string> }).headers['authorization'])}`
      : entry['msg'] === '回复完成'
        ? `content=${JSON.stringify((entry['reply'] as { content: unknown }).content)}`
        : `sessionId=${String(entry['sessionId'])}`;
  const traceId =
    typeof entry['trace_id'] === 'string' ? `${entry['trace_id'].slice(0, 8)}…` : '（没有）';
  const reqId = typeof entry['reqId'] === 'string' ? entry['reqId'] : '（没有）';
  console.log(
    `  reqId=${reqId.padEnd(5)}  trace_id=${traceId}  ${String(entry['msg'])}  ${detail}`,
  );
}

console.log('\n第三幕：工具服务出错，只有工具那一层标成错误，回复照常发完');
exporter.reset();
toolState.fail = true;
const failed = await reply('ses_demo3');
toolState.fail = false;
printTrees(exporter.getFinishedSpans());
console.log(
  `  响应状态 ${failed.statusCode}，最后一个事件：${failed.body.trim().split('\n').at(-2) ?? ''}`,
);

console.log('\n第四幕：再来 20 个并发请求，然后读 /metrics（节选）');
await Promise.all(Array.from({ length: 20 }, (_, i) => reply(`ses_load${i}`)));
const text = (await app.inject({ method: 'GET', url: '/metrics' })).body;
const wanted = [
  /^agent_time_to_first_token_seconds_bucket\{.*le="(0\.5|0\.75|1)"/,
  /^agent_time_to_first_token_seconds_(count|sum)/,
  /^agent_tool_calls_total/,
  /^agent_tokens_total/,
  /^http_requests_total/,
  /^nodejs_eventloop_delay_p99_seconds/,
];
for (const line of text.split('\n'))
  if (wanted.some((re) => re.test(line))) console.log(`  ${line}`);
// 整轮耗时的每条序列都有一行 _count：数这些行，就是这个直方图有几条序列
const turnSeries = text
  .split('\n')
  .filter((line) => line.startsWith('agent_turn_duration_seconds_count'));
console.log(
  `  agent_turn_duration_seconds 共 ${turnSeries.length} 条序列` +
    (turnSeries[0] ? `，第一条：${turnSeries[0].replace(/_count(\{.*\}) .*/, '$1')}` : ''),
);
// 已经注册过的名字再注册一次，拿到的是同一个直方图，桶的参数不起作用
const p95 = (name: string) =>
  registry.histogram(name, '', []).quantile(0.95, { model: 'fake-model' });
console.log(
  `  从分桶估算：首字时间 P95 ≈ ${p95('agent_time_to_first_token_seconds').toFixed(2)} 秒，整轮 P95 ≈ ${p95('agent_turn_duration_seconds').toFixed(2)} 秒`,
);

loopMonitor.stop();
await app.close();
await new Promise<void>((resolve) => toolServer.close(() => resolve()));
await tracing.shutdown();
