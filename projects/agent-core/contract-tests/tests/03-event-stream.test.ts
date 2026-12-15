import { describe, expect, it } from 'vitest';
import { scenario, useTarget } from '../src/harness/fixtures.ts';
import { expectResponseStatus } from '../src/harness/status.ts';

const HEARTBEAT_MS = 100;
const fixture = useTarget({ env: { HEARTBEAT_MS: String(HEARTBEAT_MS) } });

describe('第 3 步 事件流', () => {
  it('事件流返回 200 和 text/event-stream，连接后先发 retry: 1000', async () => {
    const run = await fixture().api.createRun(scenario('tool-approval'));
    const stream = await fixture().api.openEvents(run.id);
    try {
      await expectResponseStatus(stream.response, 200);
      expect(stream.response.headers.get('content-type')).toMatch(/^text\/event-stream/);
      expect(await stream.next(5000)).toEqual({ kind: 'retry', value: '1000' });
    } finally {
      stream.close();
    }
  });

  it('连接空闲时按 HEARTBEAT_MS 发送注释行心跳', async () => {
    // slow 场景每 300 毫秒才有一个事件，两次事件之间的连接是空闲的
    const run = await fixture().api.createRun(scenario('slow'));
    const stream = await fixture().api.openEvents(run.id);
    try {
      const deadline = Date.now() + HEARTBEAT_MS * 12;
      let pings = 0;
      while (pings < 3 && Date.now() < deadline) {
        const item = await stream.next(deadline - Date.now());
        if (item?.kind === 'comment') pings += 1;
        if (item === undefined) break;
      }
      expect(pings, '应在约 12 个心跳间隔内收到至少 3 次心跳').toBeGreaterThanOrEqual(3);
    } finally {
      stream.close();
    }
  });

  it('不存在的任务的事件流返回 404 not_found', async () => {
    const stream = await fixture().api.openEvents('run_missing');
    await expectResponseStatus(stream.response, 404);
    const body = (await stream.response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });
});
