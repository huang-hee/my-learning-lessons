/** 刷新、换账号、另开标签页时，每一层状态各自剩下什么 */

// region tab
type Snapshot = Record<string, string>;

/** 同一个浏览器里的标签页共用 localStorage，内存各是各的 */
const localStorage = new Map<string, string>();
const server = { sessions: '3 条会话', events: '8 个事件' };

class Tab {
  url = '/approvals/run_a/call_1';
  account = 'lin';
  cache = new Map<string, string>(); // 服务端状态：请求缓存
  rows: string[] = []; // 事件流投影
  submitting = false; // 临时状态

  load(): this {
    this.cache.set('sessions', server.sessions);
    this.rows = [server.events];
    return this;
  }
  draftKey = () => `workbench:draft:${encodeURIComponent(this.account)}/approval/run_a/call_1`;

  snapshot(): Snapshot {
    return {
      地址栏: this.url,
      服务端状态: this.cache.get('sessions') ?? '重新请求',
      事件流投影: this.rows.join('') || '从 after=0 重放',
      草稿: localStorage.get(this.draftKey()) ?? '（空）',
      偏好: localStorage.get('density') ?? '默认',
      临时状态: this.submitting ? '提交中' : '初始值',
    };
  }
}
// endregion tab

// region actions
const before = new Tab().load();
localStorage.set(before.draftKey(), '写了一半');
localStorage.set('density', '紧凑');
before.submitting = true;

/** 刷新：地址和 localStorage 还在，内存全部清空 */
const refreshed = new Tab();
refreshed.url = before.url;

/** 换账号：回到首页，按账号隔离的内容全部换掉 */
const switched = new Tab();
switched.account = 'mei';
switched.url = '/';

/** 把地址复制到另一个标签页 */
const second = new Tab();
second.url = before.url;
// endregion actions

const table = {
  操作前: before.snapshot(),
  刷新: refreshed.snapshot(),
  换账号: switched.snapshot(),
  新标签页: second.snapshot(),
};
for (const layer of Object.keys(before.snapshot())) {
  console.log(layer);
  for (const [action, state] of Object.entries(table)) {
    console.log(`  ${action}：${state[layer]}`);
  }
}
