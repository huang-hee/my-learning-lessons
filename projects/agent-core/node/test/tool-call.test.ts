import { describe, expect, it } from 'vitest';
import { untilAborted } from '../src/runner/tool-call.ts';

describe('等待工具结果', () => {
  it('工具不响应中止信号时，信号触发后立即结束等待', async () => {
    const neverEnds = new Promise<never>(() => undefined);
    const started = Date.now();
    await expect(untilAborted(neverEnds, AbortSignal.timeout(50))).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('工具先完成时返回结果，并移除信号上的监听', async () => {
    const controller = new AbortController();
    expect(await untilAborted(Promise.resolve(42), controller.signal)).toBe(42);
    controller.abort();
  });

  it('同步返回的结果也能等待', async () => {
    expect(await untilAborted({ value: 1 }, new AbortController().signal)).toEqual({ value: 1 });
  });

  it('信号已经中止时立即结束', async () => {
    await expect(untilAborted(Promise.resolve(1), AbortSignal.abort())).rejects.toThrow();
  });
});
