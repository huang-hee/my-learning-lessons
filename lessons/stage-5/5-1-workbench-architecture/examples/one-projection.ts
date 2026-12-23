/** 同一段事件，每个页面各算各的，和共用一份投影，结果差在哪里 */

// region events
interface RunEvent {
  seq: number;
  type: 'run.started' | 'message.delta' | 'run.cancelled' | 'run.completed';
}

/** 用户点了停止，6 号是终态；之后网关又把旧的 5 号补发了一遍 */
const received: RunEvent[] = [
  { seq: 4, type: 'message.delta' },
  { seq: 6, type: 'run.cancelled' },
  { seq: 5, type: 'message.delta' },
];
// endregion events

// region separate
/** 列表页：看最后收到的是什么 */
function listBadge(events: readonly RunEvent[]): string {
  const last = events.at(-1);
  return last?.type === 'run.cancelled' ? '已停止' : '生成中';
}

/** 详情页：只要出现过终态就算结束 */
function detailTitle(events: readonly RunEvent[]): string {
  return events.some(({ type }) => type === 'run.cancelled') ? '已停止' : '生成中';
}
// endregion separate

// region shared
/** 投影模块：全工作台只有这一处决定状态 */
function project(events: readonly RunEvent[]): { status: string; lastSeq: number } {
  const view = { status: '生成中', lastSeq: 0 };
  for (const event of events.toSorted((a, b) => a.seq - b.seq)) {
    if (event.seq <= view.lastSeq) continue;
    view.lastSeq = event.seq;
    if (event.type === 'run.cancelled') view.status = '已停止';
  }
  return view;
}
// endregion shared

console.log('各算各的');
console.log(`  会话列表：${listBadge(received)}`);
console.log(`  任务详情：${detailTitle(received)}`);
console.log('共用一份投影');
console.log(`  会话列表：${project(received).status}`);
console.log(`  任务详情：${project(received).status}`);
