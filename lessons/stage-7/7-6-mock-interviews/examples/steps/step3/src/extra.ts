/**
 * 核对 B、C 套现场题的额外要求。先把判题里的要求修好，再写额外的，然后在练习目录运行：
 *   node src/extra.ts frontend b
 *   node src/extra.ts fde c
 * 这个文件不用改。判题不查额外要求。
 */
import { mock } from 'node:test';
import { Portal } from './portal.ts';
import { RunFeed } from './run-feed.ts';
import { FakeRuns } from './runs.ts';
import { DemoStore } from './store.ts';
import { syncTickets } from './sync.ts';

export interface Finding {
  want: string;
  saw: string;
  ok: boolean;
}

/** B 套：100 毫秒内来的事件合成一次通知，最后一片马上显示。 */
export async function mergeNotices(Feed: typeof RunFeed): Promise<Finding[]> {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  try {
    const runs = new FakeRuns();
    const feed = new Feed(runs.connect, '住宿');
    let notices = 0;
    feed.subscribe(() => {
      notices += 1;
    });
    for (let count = 0; count < 8; count += 1) {
      runs.write('住宿', '字');
      runs.deliver();
      mock.timers.tick(10);
    }
    mock.timers.tick(100);
    await Promise.resolve();
    const merged = notices;
    runs.write('住宿', '完');
    runs.write('住宿', '。', true);
    runs.deliver();
    await Promise.resolve();
    const { text, done } = feed.getSnapshot();
    return [
      {
        want: '80 毫秒里来了 8 片，合成一次通知（来的时候先通知一次，共两次也算）',
        saw: `通知了 ${merged} 次`,
        ok: merged === 1 || merged === 2,
      },
      {
        want: '最后一片到了，不用等，马上通知，文字完整',
        saw: `通知${notices > merged ? '了' : '还没有来'}，显示「${text}」，${done ? '已完成' : '未完成'}`,
        ok: notices > merged && text === '字字字字字字字字完。' && done,
      },
    ];
  } finally {
    mock.timers.reset();
  }
}

type WithVisible = RunFeed & { setVisible?: (visible: boolean) => void };

/** C 套：页面切到后台 5 分钟就断开，回到前台从断点接着收。 */
export function pauseHidden(Feed: typeof RunFeed): Finding[] {
  const minutes = (count: number): void => {
    mock.timers.tick(count * 60_000);
  };
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  try {
    const runs = new FakeRuns();
    const feed: WithVisible = new Feed(runs.connect, '住宿');
    if (!feed.setVisible) return [{ want: '有 setVisible 方法', saw: '还没有写', ok: false }];
    feed.subscribe(() => undefined);
    runs.write('住宿', '每晚');
    runs.deliver();
    feed.setVisible(false);
    minutes(3);
    feed.setVisible(true);
    minutes(10);
    const back = runs.connections;
    feed.setVisible(false);
    minutes(4);
    const early = runs.connections;
    minutes(1);
    const late = runs.connections;
    runs.write('住宿', ' 650 元', true); // 断开以后写的
    feed.setVisible(true);
    runs.deliver();
    const { text } = feed.getSnapshot();
    const again = runs.connections;

    feed.setVisible(false);
    minutes(5);
    feed.subscribe(() => undefined);
    minutes(1);
    const mounted = runs.connections;
    feed.select('高铁');
    minutes(1);
    const switched = runs.connections;
    runs.write('高铁', '二等座');
    feed.setVisible(true);
    runs.deliver();
    const resumed = runs.connections;
    return [
      { want: '3 分钟就回来，之后一直连着', saw: `开着 ${back} 条连接`, ok: back === 1 },
      {
        want: '切走 4 分钟还连着，满 5 分钟断开',
        saw: `4 分钟时 ${early} 条，5 分钟时 ${late} 条`,
        ok: early === 1 && late === 0,
      },
      {
        want: '回到前台，补上断开时写的，不重复',
        saw: `显示「${text}」，开着 ${again} 条连接`,
        ok: text === '每晚 650 元' && again === 1,
      },
      {
        want: '在后台断开以后，再装一个面板、再换任务，都不连，回到前台才连',
        saw: `装面板后 ${mounted} 条，换任务后 ${switched} 条，回来后 ${resumed} 条，显示「${feed.getSnapshot().text}」`,
        ok:
          mounted === 0 && switched === 0 && resumed === 1 && feed.getSnapshot().text === '二等座',
      },
    ];
  } finally {
    mock.timers.reset();
  }
}

const tickets = (count: number): ConstructorParameters<typeof Portal>[0] =>
  Array.from({ length: count }, (_, index) => ({
    no: 1001 + index,
    amount: '650',
    status: '待核对',
  }));

/** B 套：老系统限流。核对时把一分钟压成一秒，仍是一个时间窗 10 次。 */
export async function respectLimit(sync: typeof syncTickets): Promise<Finding[]> {
  const portal = new Portal(tickets(40));
  portal.limit = { requests: 10, windowMs: 1000 };
  const store = new DemoStore();
  const url = await portal.start();
  const outcome = await sync({ url, login: portal.login }, store).then(
    () => '正常结束',
    (error: unknown) => String(error),
  );
  await portal.stop();
  const refused = portal.requests.filter((request) => request.endsWith('429')).length;
  return [
    {
      want: '40 张工单都搬完，同步正常结束',
      saw: `搬了 ${store.tickets.size} 张，${outcome}`,
      ok: store.tickets.size === 40 && outcome === '正常结束',
    },
    {
      want: '被拒以后等够 Retry-After 再来，被拒不超过 2 次',
      saw: `一共发了 ${portal.requests.length} 个请求，被拒 ${refused} 次`,
      ok: refused <= 2 && store.tickets.size === 40,
    },
  ];
}

/** C 套：老系统改了旧工单的状态，编号不变。 */
export async function followChanges(sync: typeof syncTickets): Promise<Finding[]> {
  const portal = new Portal(tickets(8));
  const store = new DemoStore();
  const source = { url: await portal.start(), login: portal.login };
  try {
    await sync(source, store);
    portal.update(1002, { status: '已付款' });
    portal.add({ no: 1009, amount: '480', status: '待核对' });
    await sync(source, store);
    const status = store.tickets.get(1002)?.status ?? '没有搬进来';
    const secondNight = { arrived: store.tickets.has(1009), cursor: store.cursor };
    portal.update(1003, { status: '已付款' });
    await sync(source, store);
    const quiet = store.tickets.get(1003)?.status ?? '没有搬进来';
    return [
      {
        want: '第二晚的新工单 1009 照常搬进来，断点是 1009',
        saw: `${secondNight.arrived ? '搬进来了' : '没有搬进来'}，断点 ${secondNight.cursor}`,
        ok: secondNight.arrived && secondNight.cursor === 1009,
      },
      {
        want: '1002 在老系统里改成了「已付款」，我们库里也是',
        saw: `我们库里是「${status}」`,
        ok: status === '已付款',
      },
      {
        want: '第三晚没有新工单，1003 改成了「已付款」，也要跟上，断点还是 1009',
        saw: `我们库里是「${quiet}」，断点 ${store.cursor}`,
        ok: quiet === '已付款' && store.cursor === 1009,
      },
    ];
  } finally {
    await portal.stop();
  }
}

if (import.meta.main) {
  const checks: Record<string, () => Finding[] | Promise<Finding[]>> = {
    'frontend b': () => mergeNotices(RunFeed),
    'frontend c': () => pauseHidden(RunFeed),
    'fde b': () => respectLimit(syncTickets),
    'fde c': () => followChanges(syncTickets),
  };
  const check = checks[process.argv.slice(2).join(' ')];
  if (check) {
    for (const { want, saw, ok } of await check()) {
      console.log(`${ok ? '✓' : '✗'} ${want}\n    现在：${saw}`);
    }
  } else {
    console.error('用法：node src/extra.ts frontend|fde b|c');
    process.exitCode = 1;
  }
}
