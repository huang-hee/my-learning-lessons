import { afterAll, afterEach, beforeAll, inject, type TestContext } from 'vitest';
import { Api, cancelCreatedRuns, type Run, type RunEvent } from './api.ts';
import { readEvents, readUntilClosed } from './events.ts';
import { startTarget, type Target, type TargetOptions } from './target.ts';

export interface TargetFixture {
  target: Target;
  api: Api;
}

/** 在当前测试文件里启动一个被测实例，文件结束时停止。 */
export function useTarget(options: TargetOptions = {}): () => TargetFixture {
  let fixture: TargetFixture | undefined;
  beforeAll(async () => {
    const target = await startTarget(options);
    fixture = { target, api: new Api(target.baseUrl) };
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
  return { target, api: new Api(target.baseUrl) };
}

/** 模拟模型服务的测试辅助接口地址。 */
export function mockLlmUrl(path: string): string {
  return `${inject('mockLlmBaseUrl').replace(/\/v1$/, '')}${path}`;
}

/** 选择模拟模型场景的输入。 */
export function scenario(name: string, text = ''): string {
  return `[[scenario:${name}]] ${text}`.trim();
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
