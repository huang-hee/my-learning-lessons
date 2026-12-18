import { SseTimeoutError } from '../src/harness/sse.ts';
import { describe, expect, it } from 'vitest';
import type { RunEvent } from '../src/harness/api.ts';
import { expectContiguous, readEvents, readUntilClosed } from '../src/harness/events.ts';
import { runToEnd, scenario, useTarget } from '../src/harness/fixtures.ts';
import { expectResponseStatus } from '../src/harness/status.ts';

const fixture = useTarget();

describe('第 7 步 续传：游标', () => {
  it('带 after 时只补发序号大于它的事件', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const replay = await readUntilClosed(await api.openEvents(run.id, { after: '3' }));
    expect(replay).toEqual(events.slice(3));
  });

  it('游标按十进制数值处理，前导零不影响：after=03 等同于 after=3', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const replay = await readUntilClosed(await api.openEvents(run.id, { after: '03' }));
    expect(replay).toEqual(events.slice(3));
  });

  it('带 Last-Event-ID 时从它之后续传，并且优先于 after', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const replay = await readUntilClosed(
      await api.openEvents(run.id, { lastEventId: '4', after: '1' }),
    );
    expect(replay).toEqual(events.slice(4));
  });

  it('Last-Event-ID 合法时忽略不合法的 after', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const stream = await api.openEvents(run.id, { lastEventId: '4', after: 'abc' });
    await expectResponseStatus(stream.response, 200);
    expect(await readUntilClosed(stream)).toEqual(events.slice(4));
  });

  it.each<[string, { after?: string; lastEventId?: string; hint?: string }[]]>([
    ['after 为负数', [{ after: '-1' }]],
    ['after 不是数字', [{ after: 'abc' }, { after: '１', hint: 'after 为全角数字' }]],
    ['after 是小数', [{ after: '1.5' }]],
    ['after 大于 last_seq', [{ after: '999' }]],
    [
      'Last-Event-ID 不是数字',
      [
        { lastEventId: 'x' },
        { lastEventId: '', after: '1', hint: '空 Last-Event-ID 仍优先于 after' },
      ],
    ],
    ['Last-Event-ID 大于 last_seq（即使 after 合法）', [{ lastEventId: '999', after: '0' }]],
    [
      '游标位数很多、超出整数范围',
      [{ after: '9'.repeat(40) }, { after: '9'.repeat(5000), hint: 'after 为 5000 位非零数字' }],
    ],
  ])('游标不合法（%s）返回 400 invalid_cursor', async (_, cursors) => {
    const api = fixture().api;
    const { run } = await runToEnd(api, scenario('default'));
    for (const { hint, ...cursor } of cursors) {
      const stream = await api.openEvents(run.id, cursor);
      try {
        await expectResponseStatus(stream.response, 400, hint);
        expect(
          ((await stream.response.json()) as { error: { code: string } }).error.code,
          hint,
        ).toBe('invalid_cursor');
      } finally {
        stream.close();
      }
    }
  });

  it('任务已结束且游标等于 last_seq 时返回 204，客户端据此停止重连', async () => {
    const api = fixture().api;
    const { run } = await runToEnd(api, scenario('default'));
    const byHeader = await api.openEvents(run.id, { lastEventId: String(run.last_seq) });
    await expectResponseStatus(byHeader.response, 204);
    const byQuery = await api.openEvents(run.id, { after: String(run.last_seq) });
    await expectResponseStatus(byQuery.response, 204);
  });

  it('任务未结束、游标等于 last_seq 时返回 200 并等待新事件', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('tool-approval'));
    const waiting = await api.waitForRun(
      run.id,
      (current) => current.status === 'waiting_approval',
    );
    const stream = await api.openEvents(run.id, { after: String(waiting.last_seq) });
    try {
      await expectResponseStatus(stream.response, 200);
      // 1 秒内读到任何事件都说明补发了旧事件；只有等到超时、连接仍然开着才是对的
      const replayed = await readEvents(stream, { until: () => true, timeoutMs: 1000 }).catch(
        (error: unknown) => {
          if ((error as Error).cause instanceof SseTimeoutError) return [];
          throw error;
        },
      );
      expect(replayed.length, '游标等于 last_seq 时不应补发任何旧事件').toBe(0);
      expect(stream.closed, '任务还没结束，服务端不应关闭事件流连接').toBe(false);
    } finally {
      stream.close();
    }
  });
});

describe('第 7 步 续传：断线重连', () => {
  it('断线后带 Last-Event-ID 重连：事件不重复、不遗漏、顺序正确', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('text'));
    const first = await api.openEvents(run.id);
    const head = await readEvents(first, { until: (_, all) => all.length >= 5 });
    first.close();

    const second = await api.openEvents(run.id, { lastEventId: String(head.at(-1)!.seq) });
    const tail = await readUntilClosed(second);
    const all = [...head, ...tail];
    expectContiguous(all);
    expect(all.at(-1)?.type).toBe('run.completed');
    expect((await api.getRun(run.id)).last_seq).toBe(all.at(-1)?.seq);
  });

  it('任务进行中从任意序号接入：补发与实时事件衔接处不重不漏', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('text'));
    // 在任务输出过程中的不同时刻、从不同序号接入，覆盖「补发时正好有新事件写入」的情况
    const joins: Promise<{ after: number; events: RunEvent[] }>[] = [];
    for (let index = 0; index < 8; index += 1) {
      const current = await api.waitForRun(run.id, (value) => value.last_seq >= 3 + index * 4);
      const after = Math.max(0, current.last_seq - 2);
      joins.push(
        api.openEvents(run.id, { after: String(after) }).then(async (stream) => ({
          after,
          events: await readUntilClosed(stream),
        })),
      );
    }
    const results = await Promise.all(joins);
    const final = await api.getRun(run.id);
    expect(final.status).toBe('completed');
    for (const { after, events } of results) {
      expectContiguous(events, after + 1);
      expect(events.at(-1)?.seq).toBe(final.last_seq);
    }
  });
});
