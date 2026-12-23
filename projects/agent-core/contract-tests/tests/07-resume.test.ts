import { SseTimeoutError, type SseReader } from '../src/harness/sse.ts';
import { describe, expect, it } from 'vitest';
import { TERMINAL_EVENTS, type Api, type RunEvent } from '../src/harness/api.ts';
import {
  expectContiguous,
  expectSameEvents,
  readEvents,
  readUntilClosed,
} from '../src/harness/events.ts';
import {
  runToEnd,
  scenario,
  textThenNotes,
  useTarget,
  waitForApproval,
} from '../src/harness/fixtures.ts';
import { openStalled } from '../src/harness/stalled.ts';
import { expectResponseStatus } from '../src/harness/status.ts';

const fixture = useTarget();

describe('第 7 步 续传：游标', () => {
  it('带 after 时只补发序号大于它的事件', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const replay = await readUntilClosed(await api.openEvents(run.id, { after: '3' }));
    expectSameEvents(replay, events.slice(3), '带 after=3 收到的事件');
  });

  it('游标按十进制数值处理，前导零不影响：after=03 等同于 after=3', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const replay = await readUntilClosed(await api.openEvents(run.id, { after: '03' }));
    expectSameEvents(replay, events.slice(3), '带 after=03 收到的事件');
  });

  it('带 Last-Event-ID 时从它之后续传，并且优先于 after', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const replay = await readUntilClosed(
      await api.openEvents(run.id, { lastEventId: '4', after: '1' }),
    );
    expectSameEvents(replay, events.slice(4), '带 Last-Event-ID: 4、after=1 收到的事件');
  });

  it('Last-Event-ID 合法时忽略不合法的 after', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('default'));
    const stream = await api.openEvents(run.id, { lastEventId: '4', after: 'abc' });
    await expectResponseStatus(stream.response, 200);
    const replay = await readUntilClosed(stream);
    expectSameEvents(replay, events.slice(4), '带 Last-Event-ID: 4 和不合法的 after 收到的事件');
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
      const join = api.openEvents(run.id, { after: String(after) }).then(async (stream) => ({
        after,
        events: await readUntilClosed(stream),
      }));
      // 循环还没结束就可能有连接失败，先接住，由下面的 Promise.all 统一报告
      join.catch(() => {});
      joins.push(join);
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

describe('第 7 步 续传：大量事件', () => {
  const CHUNKS = 6000;
  const CHUNK_SIZE = 100;
  const longText = scenario('long-text', JSON.stringify({ chunks: CHUNKS, size: CHUNK_SIZE }));
  const textOf = (events: RunEvent[]) =>
    events
      .filter((event) => event.type === 'message.delta')
      .map((event) => event.data.delta)
      .join('');

  it('一次补发几千个事件：从头、从中间补发都连续完整；不读取的连接不影响任务和其他连接', async () => {
    const api = fixture().api;
    const run = await api.createRun(longText);
    const url = `${api.baseUrl}/v1/runs/${run.id}/events`;
    const stalled = await openStalled(url, api.key!);
    const live = await readUntilClosed(await api.openEvents(run.id), { timeoutMs: 40_000 });
    expectContiguous(live);
    expect(textOf(live).length).toBe(CHUNKS * CHUNK_SIZE);
    expect((await api.getRun(run.id)).status).toBe('completed');

    const replay = await readUntilClosed(await api.openEvents(run.id));
    expectSameEvents(replay, live, '重新连接后从头补发的事件');
    const middle = Math.floor(live.length / 2);
    const tail = await readUntilClosed(await api.openEvents(run.id, { after: String(middle) }));
    expectSameEvents(tail, live.slice(middle), `带 after=${middle} 续传收到的事件`);

    // 积压过多时服务端可以断开它，但已经发出的部分不能缺、不能重
    const received = await stalled.resume();
    expect(received.length).toBeGreaterThan(0);
    expectContiguous(
      received.map((seq) => ({ seq })),
      1,
      '连上之后先不读、积压着的那条连接收到的事件',
    );
  });
});

/**
 * 补发还没发完、任务又写入了新事件。时机不靠等待时间，由两件事决定：
 * - 历史里有几条很大的事件，合计 6 MiB 左右，超过系统给一条连接的收发缓冲。连上之后先不读，
 *   服务端的补发就停在中途。
 * - 任务停在等待确认，批准之后才继续写事件。查询到任务写完了，再开始读。
 */
describe('第 7 步 续传：补发途中任务还在写事件', () => {
  // 文字片合计 3 MiB，之后的 message.completed 带着全文，又是 3 MiB
  const LARGE = { chunks: 6, size: 512 * 1024 };
  const TIMEOUT_MS = 40_000;

  /**
   * 读到满足条件或任务结束。积压过多时服务端可以断开连接，这时和客户端一样，
   * 带着收到的最后序号重连，所以无论服务端断不断开，读到的都应当是同一串事件。
   */
  async function follow(
    api: Api,
    runId: string,
    stream: SseReader,
    received: RunEvent[],
    until: (event: RunEvent) => boolean = () => false,
  ): Promise<SseReader> {
    let current = stream;
    for (let reconnects = 0; ; reconnects += 1) {
      const events = await readEvents(current, { until, timeoutMs: 15_000 });
      received.push(...events);
      const last = received.at(-1);
      if (last !== undefined && (until(last) || TERMINAL_EVENTS.includes(last.type))) {
        return current;
      }
      expect(reconnects, '服务端反复断开事件流，客户端一直读不完').toBeLessThan(5);
      current = await api.openEvents(runId, { lastEventId: String(last?.seq ?? 0) });
    }
  }

  it.each([
    ['第一次连接', 0, [LARGE]],
    ['带 Last-Event-ID 续接', 2, [LARGE]],
    ['历史要分很多批查', 0, [LARGE, { chunks: 1500, size: 1 }]],
  ])(
    '%s：补发期间写入的事件，和补发完之后的实时事件，都不丢、不重、不乱序',
    async (_, cursor, text) => {
      const api = fixture().api;
      const run = await api.createRun(textThenNotes(text, 2));
      const first = await waitForApproval(api, run.id);
      const stream = await api.openEvents(
        run.id,
        cursor === 0 ? {} : { lastEventId: String(cursor) },
      );
      await expectResponseStatus(stream.response, 200);
      // 补发停在中途，任务继续执行，写入第一条笔记的结果，停在第二条的确认
      await api.approve(run.id, first.callId);
      const second = await waitForApproval(api, run.id, first.lastSeq);

      const received: RunEvent[] = [];
      const current = await follow(
        api,
        run.id,
        stream,
        received,
        (event) => event.seq >= first.lastSeq,
      );
      await api.approve(run.id, second.callId);
      await follow(api, run.id, current, received);
      expectContiguous(received, cursor + 1);
      expect((await api.getRun(run.id)).last_seq).toBe(received.at(-1)?.seq);
    },
    TIMEOUT_MS,
  );

  it(
    '任务在补发途中结束：剩下的事件和终态都收到，之后连接关闭',
    async () => {
      const api = fixture().api;
      const run = await api.createRun(textThenNotes([LARGE], 1));
      const { callId } = await waitForApproval(api, run.id);
      const stream = await api.openEvents(run.id);
      await expectResponseStatus(stream.response, 200);
      await api.approve(run.id, callId);
      const ended = await api.waitForRun(run.id, (current) => current.status === 'completed');

      const received: RunEvent[] = [];
      await follow(api, run.id, stream, received);
      expectContiguous(received);
      expect(received.at(-1)).toMatchObject({ seq: ended.last_seq, type: 'run.completed' });
    },
    TIMEOUT_MS,
  );
});
