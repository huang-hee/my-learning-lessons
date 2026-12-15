import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/events/event-bus.ts';
import type { RunEvent } from '../src/store/events.ts';

const event: RunEvent = { runId: 'run_x', seq: 1, type: 'run.started', data: {}, createdAt: '' };

describe('事件总线', () => {
  it('取消订阅函数重复调用时，不会删掉之后新建的订阅', () => {
    const bus = new EventBus();
    const offA = bus.subscribe('run_x', () => undefined);
    offA();
    const received: RunEvent[] = [];
    bus.subscribe('run_x', (item) => received.push(item));
    offA();
    bus.publish(event);
    expect(received).toEqual([event]);
  });

  it('只通知订阅了这个任务的监听者', () => {
    const bus = new EventBus();
    const received: string[] = [];
    bus.subscribe('run_x', () => received.push('x'));
    bus.subscribe('run_y', () => received.push('y'));
    bus.publish(event);
    expect(received).toEqual(['x']);
  });
});
