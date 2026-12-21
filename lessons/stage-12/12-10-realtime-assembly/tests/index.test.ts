import { join } from 'node:path';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type * as Module from '../solution/src/index.ts';
import type { Frame, Topic, TopicEvent } from '../solution/src/index.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { createGateway } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

function check(summary: string, expected: unknown, run: () => unknown): void {
  let actual: unknown;
  try {
    actual = run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${summary}\n期望：${inspect(expected)}\n实际：抛出异常 ${message}`, {
      cause: error,
    });
  }
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${summary}\n期望：${inspect(expected)}\n实际：${inspect(actual)}`);
  }
}

const run = 'run:report';
const other = 'run:review';
const session = 'session:north';

function event(seq: number, name = 'run.progress'): TopicEvent {
  return { seq, event: name, at: '2026-01-01T00:00:00Z', data: { text: `片段 ${seq}` } };
}

function fixture(history = new Map<Topic, TopicEvent[]>(), runBufferSize = 20) {
  const reads: [Topic, number][] = [];
  const gateway = createGateway({
    runBufferSize,
    readAfter(topic, after) {
      reads.push([topic, after]);
      return (history.get(topic) ?? []).filter((item) => item.seq > after);
    },
  });

  function connect(connectionId: string) {
    const frames: Frame[] = [];
    let ready = true;
    gateway.open(connectionId, {
      writable: () => ready,
      send: (frame) => frames.push(frame),
    });
    return {
      frames,
      block: () => {
        ready = false;
      },
      drain: () => {
        ready = true;
        gateway.drain(connectionId);
      },
    };
  }
  return { gateway, connect, reads };
}

function sequences(frames: Frame[], id: string): number[] {
  return frames.flatMap((frame) => (frame.type === 'event' && frame.id === id ? [frame.seq] : []));
}

test('一条连接的多个订阅只收到各自主题的事件', () => {
  check(
    '同一连接订阅两个任务后同时收事件。',
    [
      { type: 'subscribed', id: 'log', topic: run, last_seq: 0 },
      { type: 'subscribed', id: 'review', topic: other, last_seq: 0 },
      { type: 'event', id: 'review', ...event(1, 'run.started') },
      { type: 'event', id: 'log', ...event(1) },
    ],
    () => {
      const { gateway, connect } = fixture();
      const { frames } = connect('browser');
      gateway.subscribe('browser', 'log', run);
      gateway.subscribe('browser', 'review', other);
      gateway.receive(other, event(1, 'run.started'));
      gateway.receive(run, event(1));
      return frames;
    },
  );
});

test('订阅编号只在同一连接上唯一，退订只移除指定订阅', () => {
  check(
    '两条连接共用编号，其中一条尝试重复订阅，然后退订。',
    [false, true, [1], [1, 2], [2]],
    () => {
      const { gateway, connect } = fixture();
      const first = connect('first');
      const second = connect('second');
      gateway.subscribe('first', 'log', run);
      const duplicate = gateway.subscribe('first', 'log', other);
      gateway.subscribe('second', 'log', run);
      gateway.subscribe('first', 'summary', run, 1);
      gateway.receive(run, event(1));
      const removed = gateway.unsubscribe('first', 'log');
      gateway.receive(run, event(2));
      return [
        duplicate,
        removed,
        sequences(first.frames, 'log'),
        sequences(second.frames, 'log'),
        sequences(first.frames, 'summary'),
      ];
    },
  );
});

test('重新连接按每个订阅给出的游标补发', () => {
  check(
    '断开后重连，同一任务的两个订阅分别从 1 和 2 之后接收。',
    [
      { type: 'subscribed', id: 'timeline', topic: run, last_seq: 1 },
      { type: 'event', id: 'timeline', ...event(2) },
      { type: 'subscribed', id: 'tail', topic: run, last_seq: 2 },
      { type: 'event', id: 'timeline', ...event(3) },
      { type: 'event', id: 'tail', ...event(3) },
    ],
    () => {
      const { gateway, connect } = fixture();
      connect('before');
      gateway.subscribe('before', 'timeline', run);
      gateway.receive(run, event(1));
      gateway.close('before');
      gateway.receive(run, event(2));
      const next = connect('after');
      gateway.subscribe('after', 'timeline', run, 1);
      gateway.subscribe('after', 'tail', run, 2);
      gateway.receive(run, event(3));
      return next.frames;
    },
  );
});

test('上游重复事件不转发，跳号时从连续游标补齐', () => {
  check('上游先重复发 2，再跳到 4，请求历史后又收到一次 4。', [[1, 2, 3, 4], [[run, 2]]], () => {
    const { gateway, connect, reads } = fixture(
      new Map([[run, [1, 2, 3, 4].map((n) => event(n))]]),
    );
    const { frames } = connect('browser');
    gateway.subscribe('browser', 'timeline', run);
    for (const seq of [1, 2, 2, 4, 4]) gateway.receive(run, event(seq));
    return [sequences(frames, 'timeline'), reads];
  });
});

test('上游断流后从网关收到的最后序号继续读取', () => {
  check(
    '网关已收到 2，客户端此时只确认订阅了游标 0，断流重连。',
    [[1, 2, 3], [[run, 2]], [1, 2, 3]],
    () => {
      const history = new Map<Topic, TopicEvent[]>();
      const { gateway, connect, reads } = fixture(history);
      const { frames } = connect('browser');
      gateway.subscribe('browser', 'timeline', run);
      gateway.receive(run, event(1));
      gateway.receive(run, event(2));
      history.set(run, [event(1), event(2), event(3)]);
      gateway.reconnectRun(run);
      const late = connect('late');
      gateway.subscribe('late', 'timeline', run);
      return [sequences(frames, 'timeline'), reads, sequences(late.frames, 'timeline')];
    },
  );
});

test('慢连接恢复后续发，其他连接持续收到实时事件', () => {
  check(
    '一条连接暂时不可写，另一条保持可写，恢复前后分别读序号。',
    [[1], [1, 2, 3], [1, 2, 3]],
    () => {
      const { gateway, connect } = fixture(new Map(), 2);
      const slow = connect('slow');
      const fast = connect('fast');
      gateway.subscribe('slow', 'timeline', run);
      gateway.subscribe('fast', 'timeline', run);
      gateway.receive(run, event(1));
      slow.block();
      gateway.receive(run, event(2));
      gateway.receive(run, event(3));
      const beforeDrain = sequences(slow.frames, 'timeline');
      slow.drain();
      return [beforeDrain, sequences(fast.frames, 'timeline'), sequences(slow.frames, 'timeline')];
    },
  );
});

test('慢订阅落出缓存后带最后已发序号要求重订，重订时能从历史补发', () => {
  check(
    '缓存大小为 2，慢订阅送出 1 后停止读取，收到恢复指令再重订。',
    [
      [{ type: 'resync_required', id: 'timeline', last_seq: 1 }],
      [1, 2, 3, 4, 5],
      true,
      [1, 2, 3, 4, 5],
      [[run, 1]],
    ],
    () => {
      const history = new Map<Topic, TopicEvent[]>([[run, [1, 2, 3, 4, 5].map((n) => event(n))]]);
      const { gateway, connect, reads } = fixture(history, 2);
      const slow = connect('slow');
      const fast = connect('fast');
      gateway.subscribe('slow', 'timeline', run);
      gateway.subscribe('fast', 'timeline', run);
      gateway.receive(run, event(1));
      slow.block();
      for (const seq of [2, 3, 4]) gateway.receive(run, event(seq));
      slow.drain();
      const control = slow.frames.filter((frame) => frame.type === 'resync_required');
      slow.block();
      const restarted = gateway.subscribe('slow', 'timeline', run, 1);
      slow.drain();
      gateway.receive(run, event(5));
      return [
        control,
        sequences(fast.frames, 'timeline'),
        restarted,
        sequences(slow.frames, 'timeline'),
        reads,
      ];
    },
  );
});

test('另一实例漏收会话通知后，从上游补齐且不重读任务主题', () => {
  check(
    '实例 B 漏通知 2、3 后收到 4，又在 Redis 断线时漏掉最后一条通知 5。',
    [
      [1, 2, 3, 4, 5],
      [1, 2, 3, 4, 5],
      [2, 3, 4, 5],
      [
        [session, 1],
        [session, 4],
      ],
    ],
    () => {
      const created = (n: number) => event(n, 'run.created');
      const history = new Map<Topic, TopicEvent[]>();
      const instanceA = fixture(history);
      const instanceB = fixture(history);
      const a = instanceA.connect('a');
      const b = instanceB.connect('b');
      instanceA.gateway.subscribe('a', 'session', session);
      instanceB.gateway.subscribe('b', 'session', session);
      instanceB.gateway.subscribe('b', 'tail', session, 1);
      instanceB.gateway.subscribe('b', 'run', run);
      const events = [1, 2, 3, 4, 5].map(created);
      history.set(session, events.slice(0, 4));
      for (const item of events.slice(0, 4)) instanceA.gateway.receive(session, item);
      instanceB.gateway.receive(session, created(1));
      instanceB.gateway.receive(session, created(4));
      history.set(session, events);
      instanceA.gateway.receive(session, created(5));
      instanceB.gateway.reconnectSessions();
      instanceB.gateway.receive(session, created(5));
      return [
        sequences(a.frames, 'session'),
        sequences(b.frames, 'session'),
        sequences(b.frames, 'tail'),
        instanceB.reads,
      ];
    },
  );
});
