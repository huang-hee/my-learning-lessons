import { afterAll, afterEach, beforeAll, expect, inject, type TestContext } from 'vitest';
import { Api, cancelCreatedRuns, type Run, type RunEvent } from './api.ts';
import { readEvents, readUntilClosed } from './events.ts';
import { KEY_A, startTarget, type Target, type TargetOptions } from './target.ts';

export interface TargetFixture {
  target: Target;
  api: Api;
}

/** 在当前测试文件里启动一个被测实例，文件结束时停止。 */
export function useTarget(options: TargetOptions = {}): () => TargetFixture {
  let fixture: TargetFixture | undefined;
  beforeAll(async () => {
    const target = await startTarget({ ...options, shared: true });
    fixture = { target, api: new Api(target.baseUrl, KEY_A, target.crash) };
  });
  // 每条用例结束后取消它留下的任务：规格只要求能同时执行一定数量的任务，
  // 不能让前面用例遗留的任务占满执行资源，影响后面的用例
  afterEach(async () => {
    if (fixture !== undefined) await cancelCreatedRuns(fixture.target.baseUrl);
  });
  afterAll(async () => {
    await fixture?.target.stop();
  });
  return () => {
    if (fixture === undefined) throw new Error('被测实例还没有启动');
    fixture.target.crash.check();
    return fixture;
  };
}

/**
 * 在用例里启动一个实例（重启类用例用），用例结束时无论成败都停止它，
 * 不留到测试进程退出时才清理。
 */
export async function startForThisTest(
  onTestFinished: TestContext['onTestFinished'],
  options: TargetOptions = {},
): Promise<TargetFixture> {
  const target = await startTarget(options);
  onTestFinished(() => target.stop());
  return { target, api: new Api(target.baseUrl, KEY_A, target.crash) };
}

/** 模拟模型服务的测试辅助接口地址。 */
export function mockLlmUrl(path: string): string {
  return `${inject('mockLlmBaseUrl').replace(/\/v1$/, '')}${path}`;
}

/** 选择模拟模型场景的输入。 */
export function scenario(name: string, text = ''): string {
  return `[[scenario:${name}]] ${text}`.trim();
}

/** 让模型调用一次指定的工具，拿到结果后回复「完成」。marker 用来在模拟模型的记录里找到这个任务。 */
export function callTool(name: string, args: unknown, marker = ''): string {
  return scenario('call-tool', JSON.stringify({ name, arguments: args, marker }));
}

/** 让模型不停顿地输出几段文字（分片数 × 每片字符数），再依次请求保存 notes 条笔记，每条都要确认。 */
export function textThenNotes(text: { chunks: number; size: number }[], notes: number): string {
  const calls = Array.from({ length: notes }, (_, index) => ({
    name: 'save_note',
    arguments: { title: `第 ${index + 1} 条`, content: '内容' },
  }));
  return scenario('text-then-tools', JSON.stringify({ text, calls }));
}

/** 让模型原样发出这些分片（对象写成 JSON，字符串照原文），用来给出少见的流格式。 */
export function rawStream(
  frames: unknown[],
  options: { contentType?: string; eol?: string; sliceBytes?: number } = {},
): string {
  return scenario('raw-stream', JSON.stringify({ frames, ...options }));
}

export const DONE = '[DONE]';

/** 一个普通的流式分片。 */
export function chunk(
  delta: Record<string, unknown>,
  finishReason: string | null = null,
): Record<string, unknown> {
  return { choices: [{ index: 0, delta, finish_reason: finishReason }] };
}

export interface ModelMessage {
  role: string;
  content: string | null;
  tool_call_id?: string;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}

export interface ModelRequest {
  model?: unknown;
  stream?: unknown;
  stream_options?: { include_usage?: unknown };
  messages: ModelMessage[];
  tools?: {
    type?: string;
    function?: { name?: string; description?: string; parameters?: unknown };
  }[];
}

/** 模拟模型收到的请求里，最后一条用户消息包含 marker 的那些，按到达顺序。 */
export async function modelRequests(
  marker: string,
): Promise<{ requests: ModelRequest[]; authorizations: (string | null)[] }> {
  const response = await fetch(mockLlmUrl(`/_mock/requests?contains=${marker}`));
  return (await response.json()) as {
    requests: ModelRequest[];
    authorizations: (string | null)[];
  };
}

/** 发起任务，等模型请求保存笔记后批准，返回结束后的任务和笔记 id。 */
export async function saveNote(
  api: Api,
  note: { title: string; content: string },
): Promise<{ run: Run; noteId: string }> {
  const { run, stream, events } = await runUntil(
    api,
    callTool('save_note', note),
    'tool.approval_required',
  );
  await api.approve(run.id, events.at(-1)!.data.call_id!);
  const rest = await readUntilClosed(stream);
  const result = rest.find((event) => event.type === 'tool.completed')?.data.result;
  return { run: await api.getRun(run.id), noteId: String(result?.note_id) };
}

/**
 * 发起任务并从头读完它的事件流，返回最终状态、全部事件和每个事件在本地收到的时刻（按序号）。
 * 量超时这类耗时时用收到的时刻，而不是事件自带的 at：不依赖被测实现把时间写对。
 */
export async function runToEnd(
  api: Api,
  input: string,
  options: { sessionId?: string; timeoutMs?: number } = {},
): Promise<{ run: Run; events: RunEvent[]; receivedAt: Map<number, number> }> {
  const created = await api.createRun(input, { sessionId: options.sessionId });
  const stream = await api.openEvents(created.id);
  const receivedAt = new Map<number, number>();
  const events = await readUntilClosed(stream, {
    timeoutMs: options.timeoutMs,
    onEvent: (event) => receivedAt.set(event.seq, Date.now()),
  });
  return { run: await api.getRun(created.id), events, receivedAt };
}

/** 两个事件在本地收到的时间间隔（毫秒）。 */
export function elapsedBetween(
  receivedAt: Map<number, number>,
  from: RunEvent | undefined,
  to: RunEvent | undefined,
): number {
  const start = from === undefined ? undefined : receivedAt.get(from.seq);
  const end = to === undefined ? undefined : receivedAt.get(to.seq);
  if (start === undefined || end === undefined) throw new Error('没有收到要计时的事件');
  return end - start;
}

/** 发起任务，读事件直到出现某类事件（不关闭连接，返回读取器以便继续读）。 */
export async function runUntil(
  api: Api,
  input: string,
  type: string,
  options: { sessionId?: string } = {},
) {
  const run = await api.createRun(input, options);
  const stream = await api.openEvents(run.id);
  const events = await readEvents(stream, { until: (event) => event.type === type });
  if (events.at(-1)?.type !== type) {
    stream.close();
    throw new Error(
      `事件流结束前没有出现 ${type}，收到：${events.map((event) => event.type).join(', ')}`,
    );
  }
  return { run, stream, events };
}

/** 等任务在 after 之后再次停在等待确认，返回那个调用的 id 和这时的最后序号。 */
export async function waitForApproval(api: Api, runId: string, after = 0) {
  const run = await api.waitForRun(
    runId,
    (current) => current.status === 'waiting_approval' && current.last_seq > after,
  );
  const stream = await api.openEvents(runId, { after: String(run.last_seq - 1) });
  const [event] = await readEvents(stream, { until: () => true });
  stream.close();
  expect(event?.type).toBe('tool.approval_required');
  return { callId: event!.data.call_id!, lastSeq: run.last_seq };
}
