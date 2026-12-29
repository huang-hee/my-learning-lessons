/** 把两道现场题各演一遍。用的是练习里的 run-feed.ts 和 sync.ts。 */
import { existsSync, readFileSync } from 'node:fs';
import { Portal } from './portal.ts';
import { RunFeed } from './run-feed.ts';
import { FakeRuns } from './runs.ts';
import { DemoStore } from './store.ts';
import { syncTickets } from './sync.ts';

console.log('第 1 幕　两个面板看同一次运行，中途关掉一个');
{
  const runs = new FakeRuns();
  const feed = new RunFeed(runs.connect, '住宿');
  const steady = feed.getSnapshot() === feed.getSnapshot();
  console.log(`  没有新事件时快照${steady ? '不变' : '每次都是新对象，React 会不停地重新渲染'}`);
  feed.subscribe(() => undefined);
  const closeProgress = feed.subscribe(() => undefined);
  runs.write('住宿', '每晚');
  runs.deliver();
  closeProgress();
  runs.write('住宿', ' 650 元', true);
  runs.deliver();
  console.log(`  留下的面板显示「${feed.getSnapshot().text}」，开着 ${runs.connections} 条连接`);
}

console.log('第 2 幕　从住宿切到高铁，住宿的最后一条刚好在路上');
{
  const runs = new FakeRuns();
  const feed = new RunFeed(runs.connect, '住宿');
  feed.subscribe(() => undefined);
  runs.write('住宿', '每晚');
  runs.write('高铁', '二等座');
  runs.deliver();
  runs.write('住宿', ' 650 元', true);
  feed.select('高铁');
  runs.deliver();
  console.log(`  高铁的面板显示「${feed.getSnapshot().text}」，开着 ${runs.connections} 条连接`);
}

console.log('第 3 幕　夜里同步 8 张工单，读完第一页令牌就失效了');
{
  const amounts = ['650', '480', '650', '待定', '320', '19.99', '1,280.50', '99.9'];
  const portal = new Portal(
    amounts.map((amount, index) => ({ no: 1001 + index, amount, status: '待核对' })),
  );
  const store = new DemoStore();
  const url = await portal.start();
  portal.afterReply = () => {
    if (portal.requests.length === 1) portal.expire();
  };
  const outcome = await syncTickets({ url, login: portal.login }, store).then(
    () => '正常结束',
    (error: unknown) => `报错：${String(error)}`,
  );
  await portal.stop();
  console.log(`  老系统收到：${portal.requests.join('；')}`);
  const cents = [...store.tickets.values()].sort((a, b) => a.no - b.no);
  console.log(`  同步${outcome}，断点 ${store.cursor}`);
  console.log(`  入库：${cents.map((ticket) => `${ticket.no}=${ticket.cents} 分`).join('、')}`);
  console.log(`  留给人处理：${[...store.rejected.keys()].join('、') || '没有'}`);
}

const sheet = new URL('../worksheet.md', import.meta.url);
if (!existsSync(sheet) || !/^- 岗位和题组：.*\S/m.test(readFileSync(sheet, 'utf8'))) {
  console.log('\n提醒：worksheet.md 还没有填。判题不查它，但两轮面试的复盘要靠它。');
}
