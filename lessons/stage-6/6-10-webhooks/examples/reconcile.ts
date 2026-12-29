// 对账：通知可能整个丢掉，定时拿对方的清单来比
import { accept, type Delivery } from '../solution/src/inbox.ts';
import { openStore } from '../solution/src/store.ts';

const db = openStore(':memory:');
const source = 'policy-hub';
const event = (eventId: string): Delivery => ({ source, eventId, body: `{"id":"${eventId}"}` });

// 对方那边发生过的事件；我们这边服务停了一阵，没收到 evt-2 和 evt-3
const remote = ['evt-1', 'evt-2', 'evt-3', 'evt-4'].map(event);
for (const received of ['evt-1', 'evt-4']) accept(db, event(received), 0);

// #region reconcile
function reconcile(events: Delivery[], now: number) {
  // 走的是和 Webhook 一样的入口：已经有的自动跳过，缺的补进收件表
  return events.filter((item) => accept(db, item, now) === 'accepted').map((item) => item.eventId);
}
// #endregion reconcile

console.log(`第一次对账，补上：${reconcile(remote, 1).join('、')}`);
console.log(`再对一次，补上：${reconcile(remote, 2).join('、') || '没有'}`);
