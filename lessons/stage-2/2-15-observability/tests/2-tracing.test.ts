import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { afterEach, test } from 'vitest';
import {
  check,
  checkAll,
  createHarness,
  describeSpans,
  gate,
  parentOf,
  parseLines,
  within,
  type Harness,
} from './support.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const ROUTE_SPAN = 'POST /api/sessions/:id/reply';
const UPSTREAM_TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const UPSTREAM_SPAN = '00f067aa0ba902b7';

/** 请求的 span 和同一条 trace 里的其他 span */
function traceOf(spans: readonly ReadableSpan[]) {
  const root = spans.find((span) => span.name === ROUTE_SPAN);
  const traceId = root?.spanContext().traceId;
  // 按结束的先后排：span 一结束就交给 exporter。开始时间只精确到毫秒，几个 span 可能同一毫秒开始
  const rest = spans.filter((s) => s !== root && s.spanContext().traceId === traceId);
  return { root, rest };
}

const TREE_REQUIREMENT =
  '一次请求的 span 组成一棵树：请求下面依次是读历史、模型、工具、模型、写消息，日志带着当前的 trace_id 和 span_id';

/** 日志里的字段写进说明：没有这个字段时写「（没有）」 */
const show = (value: unknown) => (value === undefined ? '（没有）' : JSON.stringify(value));

function rootProblem(spans: readonly ReadableSpan[]): string {
  return `没有找到名为「${ROUTE_SPAN}」的请求 span（记录到的：${describeSpans(spans)}）`;
}

/** 请求的 span 没有、或者其他 span 没接在它下面时，后面几条没法检查：提示先满足第一条 */
function requireRoot(spans: readonly ReadableSpan[]): void {
  const root = spans.find((span) => span.name === ROUTE_SPAN);
  const children = spans.filter(
    (span) => root !== undefined && parentOf(span) === root.spanContext().spanId,
  );
  check(
    root !== undefined && children.length > 0,
    `请求的 span 还没有组成一棵树：先满足「${TREE_REQUIREMENT}」。`,
    `名为「${ROUTE_SPAN}」的 span，下面挂着读历史、模型等 span`,
    root === undefined
      ? describeSpans(spans)
      : `请求 span 下面没有子 span（记录到的：${describeSpans(spans)}）`,
  );
}

test(TREE_REQUIREMENT, async () => {
  harness = await createHarness();
  const h = harness;
  const response = await h.reply({ session: 'ses_tree', requestId: 'req-tree' });
  check(response.status === 200, '请求应该成功。', '200', String(response.status));
  const spans = h.exporter.getFinishedSpans();
  const { root, rest } = traceOf(spans);
  const problems: string[] = [];
  if (root === undefined) {
    checkAll(
      [rootProblem(spans)],
      '请求 span 下面依次是 db.loadHistory、model.stream、tool.search、model.stream、db.saveMessage',
    );
    return;
  }
  if (root.kind !== SpanKind.SERVER) problems.push('请求 span 的 kind 应该是 SERVER');
  if (parentOf(root) !== undefined)
    problems.push('没有上游时，请求 span 应该是树根，不该有父 span');
  const names = rest.map((s) => s.name);
  const want = ['db.loadHistory', 'model.stream', 'tool.search', 'model.stream', 'db.saveMessage'];
  if (names.join() !== want.join()) {
    problems.push(`请求 span 下面的 span 按先后是：${names.join('、') || '（没有）'}`);
  }
  const elsewhere = spans.filter(
    (s) => s !== root && s.spanContext().traceId !== root.spanContext().traceId,
  );
  if (elsewhere.length > 0) {
    problems.push(
      `${[...new Set(elsewhere.map((s) => s.name))].join('、')} 不在请求的 trace 里：开了请求 span 之后，后面的钩子和处理函数要在它的上下文里执行`,
    );
  }
  const strays = rest.filter((s) => parentOf(s) !== root.spanContext().spanId);
  if (strays.length > 0) {
    problems.push(`${strays.map((s) => s.name).join('、')} 的父 span 不是请求 span`);
  }
  const { parsed } = parseLines(h.lines);
  const dbSpan = rest.find((s) => s.name === 'db.loadHistory');
  const dbLog = parsed.find((l) => l.msg === '读取历史消息');
  if (dbSpan !== undefined && dbLog !== undefined) {
    if (
      dbLog['trace_id'] !== dbSpan.spanContext().traceId ||
      dbLog['span_id'] !== dbSpan.spanContext().spanId
    ) {
      problems.push(
        `「读取历史消息」那行日志的 trace_id、span_id 是 ${show(dbLog['trace_id'])}、${show(dbLog['span_id'])}，应该是 db.loadHistory 这个 span 的`,
      );
    }
  }
  const routeLog = parsed.find((l) => l.msg === '收到消息');
  if (routeLog !== undefined && routeLog['span_id'] !== root.spanContext().spanId) {
    problems.push(
      `「收到消息」那行日志的 span_id 是 ${show(routeLog['span_id'])}，应该是请求 span 的`,
    );
  }
  checkAll(
    problems,
    '请求 span 下面依次是 db.loadHistory、model.stream、tool.search、model.stream、db.saveMessage，日志带着所在 span 的编号',
  );
});

test('出错的那一层 span 标记为错误并记下异常：工具失败不影响请求的状态，数据库失败时请求的 span 也是错误', async () => {
  harness = await createHarness({ failSessions: ['ses_db_down'] });
  const h = harness;
  const problems: string[] = [];

  h.tool.fail = true;
  const toolFailed = await h.reply({ session: 'ses_tool_down' });
  check(
    toolFailed.status === 200 && toolFailed.body.includes('event: done'),
    '工具出错时，chat.ts 会把错误告诉模型、照常回答，请求应该成功。',
    '200，回复以 done 结束',
    `${toolFailed.status}，${toolFailed.body.slice(-60)}`,
  );
  requireRoot(h.exporter.getFinishedSpans());
  const first = traceOf(h.exporter.getFinishedSpans());
  const toolSpan = first.rest.find((s) => s.name === 'tool.search');
  if (first.root === undefined) problems.push(rootProblem(h.exporter.getFinishedSpans()));
  else if (first.root.status.code === SpanStatusCode.ERROR) {
    problems.push('工具失败、请求照常回答时，请求 span 被标成了错误：只有工具那一层出错');
  }
  if (toolSpan === undefined) problems.push('工具失败时没有 tool.search 这个 span');
  else {
    if (toolSpan.status.code !== SpanStatusCode.ERROR)
      problems.push('工具失败时 tool.search 没有标记为错误（status.code 应该是 ERROR）');
    if (!toolSpan.events.some((e) => e.name === 'exception'))
      problems.push('工具失败时 tool.search 没有记下异常（应该有一个 exception 事件）');
  }

  h.tool.fail = false;
  h.exporter.reset();
  const dbFailed = await h.reply({ session: 'ses_db_down' });
  check(
    dbFailed.status === 500,
    '数据库读不出历史时，请求应该返回 500。',
    '500',
    String(dbFailed.status),
  );
  const second = traceOf(h.exporter.getFinishedSpans());
  const dbSpan = second.rest.find((s) => s.name === 'db.loadHistory');
  if (second.root === undefined) problems.push(rootProblem(h.exporter.getFinishedSpans()));
  else if (second.root.status.code !== SpanStatusCode.ERROR)
    problems.push('请求返回 500 时，请求 span 没有标记为错误');
  if (dbSpan === undefined) problems.push('数据库失败时没有 db.loadHistory 这个 span');
  else if (
    dbSpan.status.code !== SpanStatusCode.ERROR ||
    !dbSpan.events.some((e) => e.name === 'exception')
  ) {
    problems.push('数据库失败时 db.loadHistory 应该标记为错误、并记下异常');
  }
  checkAll(
    problems,
    '出错的 span 标记 ERROR 并有 exception 事件；请求 span 只在返回 5xx 时标记 ERROR',
  );
});

test('带着上游的 traceparent 时接在它下面，调用工具时把 traceparent 传给工具服务', async () => {
  harness = await createHarness();
  const h = harness;
  const problems: string[] = [];
  await h.reply({ session: 'ses_up', traceparent: `00-${UPSTREAM_TRACE}-${UPSTREAM_SPAN}-01` });
  // 接错了上游时请求 span 不在这条 trace 里，所以只按名字找
  requireRoot(h.exporter.getFinishedSpans());
  const { root, rest } = traceOf(h.exporter.getFinishedSpans());
  if (root === undefined) {
    checkAll([rootProblem(h.exporter.getFinishedSpans())], '请求 span 接在上游的 span 下面');
    return;
  }
  if (root.spanContext().traceId !== UPSTREAM_TRACE) {
    problems.push(
      `请求 span 的 trace 编号是 ${root.spanContext().traceId}，应该沿用上游的 ${UPSTREAM_TRACE}`,
    );
  }
  if (parentOf(root) !== UPSTREAM_SPAN) {
    problems.push(
      `请求 span 的父 span 是 ${parentOf(root) ?? '（没有）'}，应该是上游的 ${UPSTREAM_SPAN}`,
    );
  }
  const toolSpan = rest.find((s) => s.name === 'tool.search');
  const sent = h.tool.requests.at(-1)?.['traceparent'];
  const want =
    toolSpan === undefined
      ? undefined
      : `00-${toolSpan.spanContext().traceId}-${toolSpan.spanContext().spanId}-01`;
  if (sent === undefined) problems.push('工具服务收到的请求里没有 traceparent 请求头');
  else if (want !== undefined && sent !== want) {
    problems.push(
      `工具服务收到的 traceparent 是 ${String(sent)}，应该是 ${want}（parent 是 tool.search 这个 span）`,
    );
  }

  // 没有上游时，开一条新的 trace，照样传给工具服务
  h.exporter.reset();
  await h.reply({ session: 'ses_new' });
  const fresh = traceOf(h.exporter.getFinishedSpans()).root;
  const sentFresh = h.tool.requests.at(-1)?.['traceparent'];
  if (
    fresh !== undefined &&
    (fresh.spanContext().traceId === UPSTREAM_TRACE || /^0+$/.test(fresh.spanContext().traceId))
  ) {
    problems.push('没有上游时应该开一条新的 trace，现在用的不是新编号');
  }
  if (
    fresh !== undefined &&
    typeof sentFresh === 'string' &&
    !sentFresh.includes(fresh.spanContext().traceId)
  ) {
    problems.push(`没有上游时，工具服务收到的 traceparent（${sentFresh}）不属于这次请求的 trace`);
  }
  checkAll(
    problems,
    '请求 span 沿用上游的 trace 编号、以上游 span 为父；工具服务收到的 traceparent 指向 tool.search',
  );
});

test('流式回复的 span 在最后一段发完才结束', async () => {
  harness = await createHarness();
  const h = harness;
  // 在模型吐出第一段之后、第二段之前停住
  const paused = gate();
  h.pause.step = 'model.chunk';
  h.pause.hook = () => paused.wait();
  const pending = h.reply({ session: 'ses_stream' });
  const reached = await within(paused.reached, 5000);
  const finishedWhilePaused = h.exporter.getFinishedSpans().map((s) => s.name);
  h.pause.step = undefined;
  paused.open();
  const response = await pending;
  requireRoot(h.exporter.getFinishedSpans());
  check(
    reached,
    '模型应该开始流式输出，判题才能在中途停住它。',
    '模型吐出第一段后停住',
    `没有走到这一步，响应状态 ${response.status}`,
  );

  const problems: string[] = [];
  const modelSpansWhilePaused = finishedWhilePaused.filter(
    (name) => name === 'model.stream',
  ).length;
  if (modelSpansWhilePaused > 1) {
    problems.push('第二轮模型还在输出时，它的 model.stream span 已经结束了：span 要等流读完才结束');
  }
  if (finishedWhilePaused.includes(ROUTE_SPAN)) {
    problems.push('回复还在流式发送时，请求 span 已经结束了：处理函数返回时响应还没发完');
  }
  const all = h.exporter.getFinishedSpans();
  const { root, rest } = traceOf(all);
  if (root === undefined) problems.push(rootProblem(all));
  const lastModel = rest.filter((s) => s.name === 'model.stream').at(-1);
  if (lastModel === undefined) problems.push('没有找到 model.stream 这个 span');
  // 结束的先后看导出的顺序：span 一结束就交给 exporter。不比结束时间：各个 span 的时间戳有零点几毫秒的误差
  if (root !== undefined && lastModel !== undefined && all.indexOf(root) < all.indexOf(lastModel)) {
    problems.push('请求 span 比第二轮的 model.stream 先结束了');
  }
  checkAll(
    problems,
    '流式输出期间，第二轮的 model.stream 和请求 span 都还没结束；发完之后都结束了',
  );
});
