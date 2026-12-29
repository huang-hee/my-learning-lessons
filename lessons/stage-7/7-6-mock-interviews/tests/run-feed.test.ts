import { afterAll, beforeAll, test, vi } from 'vitest';
import type * as FeedModule from '../solution/src/run-feed.ts';
import type { RunFeed } from '../solution/src/run-feed.ts';
import { equal, fail, guard, load, settle, Wire } from './support.ts';

const { RunFeed: Feed } = await load<typeof FeedModule>('run-feed.ts');

beforeAll(() => {
  vi.useFakeTimers();
});
afterAll(() => {
  vi.useRealTimers();
});

/** 最后一个面板卸载以后，过一会儿再断开也是对的，最多这么久。 */
const LEAVE_MS = 10_000;

type Panels = Pick<RunFeed, 'getSnapshot' | 'subscribe' | 'select'>;

/** 接到判题用的服务端上。练习代码抛出的异常，都带上当时在做什么。 */
function start(): { wire: Wire; feed: Panels } {
  const wire = new Wire();
  const real = guard('新建 RunFeed 时', () => new Feed(wire.connect, 'run-1'));
  const feed: Panels = {
    getSnapshot: () => guard('取快照时', () => real.getSnapshot()),
    subscribe: (listener) => {
      const leave = guard('装上面板时', () => real.subscribe(listener));
      return () => {
        guard('卸载面板时', leave);
      };
    },
    select: (runId) => {
      guard(`换到 ${runId} 时`, () => {
        real.select(runId);
      });
    },
  };
  return { wire, feed };
}

/** 装上一个面板，记下它被通知了几次。 */
function mount(feed: Panels, onNotify?: () => void): { count: number; unmount: () => void } {
  const panel = { count: 0, unmount: (): void => undefined };
  panel.unmount = feed.subscribe(() => {
    panel.count += 1;
    onNotify?.();
  });
  return panel;
}

test('前端：没有新事件时，每次取到的快照是同一个对象；来了新事件才换新的，旧的不变', async () => {
  const { wire, feed } = start();
  if (feed.getSnapshot() !== feed.getSnapshot()) {
    fail('还没有事件，连着取两次快照', '同一个对象', '两个不同的对象，React 会以为一直在变');
  }
  mount(feed);
  wire.write('run-1', '每晚');
  await settle();
  const first = feed.getSnapshot();
  if (feed.getSnapshot() !== first) {
    fail('收到一条事件以后，连着取两次快照', '同一个对象', '两个不同的对象');
  }
  const kept = { ...first };
  wire.write('run-1', ' 650 元', true);
  await settle();
  const second = feed.getSnapshot();
  if (second === first) {
    fail('又来了一条事件', '快照换成新的对象', '还是原来那个对象，React 不会重新渲染');
  }
  equal('来了新事件以后，回头看原来那份快照', kept, { ...first });
  equal(
    '两条事件都收到以后的快照',
    { runId: 'run-1', seq: 2, text: '每晚 650 元', done: true },
    {
      ...second,
    },
  );
});

test('前端：一个面板卸载，其余的照样收到；最后一个卸载才断开连接', async () => {
  const { wire, feed } = start();
  const answer = mount(feed);
  const progress = mount(feed);
  equal('装上两个面板以后开着的连接', ['run-1'], wire.open);
  answer.unmount();
  await settle();
  equal('两个面板卸载了一个，开着的连接', ['run-1'], wire.open);
  const before = progress.count;
  wire.write('run-1', '每晚');
  await settle();
  if (progress.count === before) fail('卸载一个以后来了新事件', '另一个面板收到通知', '没有收到');
  progress.unmount();
  await settle(LEAVE_MS);
  equal('最后一个面板也卸载，过了 10 秒，还开着的连接', [], wire.open);
});

test('前端：通知的途中有面板卸载，其余的一个不漏', async () => {
  const { wire, feed } = start();
  const names = ['第二个', '第三个', '第四个'];
  const leaving = mount(feed, () => {
    leaving.unmount();
  });
  const others = names.map(() => mount(feed));
  wire.write('run-1', '每晚');
  await settle();
  const missed = names.filter((_, index) => others[index]?.count === 0);
  if (missed.length > 0) {
    fail(
      '四个面板，第一个收到通知就卸载自己',
      '其余三个都收到这次通知',
      `${missed.join('、')}没有收到`,
    );
  }
});

test('前端：换到另一次运行，旧连接关掉，它迟到的事件不混进来', async () => {
  const { wire, feed } = start();
  const panel = mount(feed);
  wire.write('run-1', '住宿');
  await settle();
  const before = panel.count;
  feed.select('run-3'); // 这次运行还没有事件，面板要靠这次通知清空旧的字
  await settle();
  equal(
    '从 run-1 换到还没有事件的 run-3',
    { runId: 'run-3', seq: 0, text: '', done: false },
    { ...feed.getSnapshot() },
  );
  if (panel.count === before) {
    fail('从 run-1 换到还没有事件的 run-3', '面板收到通知，清空旧的字', '没有通知，旧的字还留着');
  }
  feed.select('run-1');
  await settle();

  wire.write('run-2', '高铁');
  feed.select('run-2');
  await settle();
  equal('从 run-1 换到 run-2 以后开着的连接', ['run-2'], wire.open);
  const old = wire.links.find((link) => link.runId === 'run-1');
  if (!old) fail('面板装上以后，看的是 run-1', '有一条 run-1 的连接', '没有连接');
  wire.send(old, { seq: 2, text: '每晚 650 元', last: true });
  await settle();
  equal(
    'run-1 迟到的第 2 条送到以后，run-2 的快照',
    { runId: 'run-2', seq: 1, text: '高铁', done: false },
    {
      ...feed.getSnapshot(),
    },
  );

  // 再换回 run-1：最早那条连接的事件，抢在新连接补发之前送到
  wire.write('run-1', '每晚 650 元');
  wire.write('run-1', '，以现行版本为准', true);
  wire.eager = false;
  feed.select('run-1');
  wire.send(old, { seq: 3, text: '，以现行版本为准', last: true });
  const link = wire.links.at(-1);
  if (link) wire.replay(link);
  await settle();
  equal(
    '换走又换回 run-1，最早那条连接的第 3 条抢先送到，新连接再从头补发',
    '住宿每晚 650 元，以现行版本为准',
    feed.getSnapshot().text,
  );

  panel.unmount();
  await settle(LEAVE_MS);
  feed.select('run-2');
  await settle();
  equal('面板都卸载了，再换到 run-2，开着的连接', [], wire.open);
});

test('前端：面板全部卸载又装上，接着往下收，不丢字也不重复', async () => {
  const { wire, feed } = start();
  mount(feed).unmount(); // StrictMode 在开发时会这样装两次
  const panel = mount(feed);
  wire.write('run-1', '住宿');
  wire.write('run-1', '每晚');
  await settle();
  equal('装上、卸载、马上又装上，再来两条事件', '住宿每晚', feed.getSnapshot().text);
  panel.unmount();
  await settle(LEAVE_MS);
  wire.write('run-1', ' 650 元', true); // 没有人看的时候写的
  wire.eager = false;
  mount(feed);
  await settle();
  equal('又装上了，服务端还没开始补发，面板先显示', '住宿每晚', feed.getSnapshot().text);
  const link = wire.links.at(-1);
  if (link) wire.replay(link);
  await settle();
  equal(
    '卸载以后服务端又写了一条，再装上',
    { runId: 'run-1', seq: 3, text: '住宿每晚 650 元', done: true },
    {
      ...feed.getSnapshot(),
    },
  );
});

test('前端：中间缺了一条，停在缺口前面，不算完成；补上以后接着往下收', async () => {
  const { wire, feed } = start();
  mount(feed);
  wire.write('run-1', '每晚');
  wire.write('run-1', ' 650 元');
  wire.eager = false;
  wire.losing = true;
  wire.write('run-1', '，跨生效日的另算');
  wire.losing = false;
  wire.write('run-1', '。', true);
  await settle();
  equal(
    '收到第 1、2、4 条，第 4 条是结束，第 3 条丢在路上',
    { runId: 'run-1', seq: 2, text: '每晚 650 元', done: false },
    { ...feed.getSnapshot() },
  );
  // 等着补发的写法还是原来那条连接，自己重连的写法是新的一条
  const link = wire.links.at(-1);
  if (link) wire.replay(link);
  await settle();
  equal(
    '服务端把第 3、4 条补发以后',
    { runId: 'run-1', seq: 4, text: '每晚 650 元，跨生效日的另算。', done: true },
    { ...feed.getSnapshot() },
  );
});
