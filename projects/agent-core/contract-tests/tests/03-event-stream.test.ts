import { describe, expect, it } from 'vitest';
import { scenario, useTarget } from '../src/harness/fixtures.ts';
import { SseTimeoutError } from '../src/harness/sse.ts';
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
    // 模型一直不输出，期间没有任何事件，连接一直空闲
    const run = await fixture().api.createRun(scenario('hang'));
    const stream = await fixture().api.openEvents(run.id);
    try {
      // 从第一次心跳开始计时，不受任务启动快慢影响；留一倍余量，繁忙的机器上也不误判
      const nextPing = async () => {
        for (;;) {
          const item = await stream.next(5000).catch((error: unknown) => {
            if (!(error instanceof SseTimeoutError)) throw error;
            throw new Error(
              `${error.message}\n期望：没有事件时，每隔 HEARTBEAT_MS（这里是 ${HEARTBEAT_MS} 毫秒）发一行以冒号开头的注释\n实际：5 秒内一行也没有`,
            );
          });
          if (item === undefined) throw new Error('任务还没结束，事件流就被关闭了');
          if (item.kind === 'comment') return Date.now();
        }
      };
      const first = await nextPing();
      let last = first;
      for (let count = 0; count < 10; count += 1) last = await nextPing();
      expect(last - first, '10 次心跳应在约 10 个间隔内到达').toBeLessThan(HEARTBEAT_MS * 20);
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
