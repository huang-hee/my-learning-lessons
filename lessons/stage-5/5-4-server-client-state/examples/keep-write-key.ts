import { UnknownResultError } from '../solution/src/session-api.ts';

type Post = (text: string, key: string) => Promise<void>;

/** 「发表评论」的数据源：见过的键不再保存。第一次执行成功，但是响应丢了 */
function createServer() {
  const comments: string[] = [];
  const seen = new Set<string>();
  let calls = 0;
  const post: Post = (text, key) => {
    calls += 1;
    if (!seen.has(key)) comments.push(text);
    seen.add(key);
    return calls === 1 ? Promise.reject(new UnknownResultError('等待响应超时')) : Promise.resolve();
  };
  return { comments, post };
}

/** 代替 localStorage 和 sessionStorage */
function createStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => void items.set(name, value),
    removeItem: (name: string) => void items.delete(name),
  };
}

// #region keep
/** 还不知道结果的写入。重试时键和内容都要和第一次一样 */
interface Waiting {
  key: string;
  text: string;
  sentAt: number;
}
const DAY = 24 * 60 * 60 * 1000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const nameOf = (account: string, session: string) =>
  `workbench:write:${account}/comment/${session}`;

async function send(store: Store, name: string, waiting: Waiting, post: Post) {
  // 先存再发。存不进去会在这里抛错，请求就不发了
  store.setItem(name, JSON.stringify(waiting));
  try {
    await post(waiting.text, waiting.key);
  } catch (error) {
    // 不知道结果时留着记录，只有明确被拒绝才往下走
    if (error instanceof UnknownResultError) return;
  }
  store.removeItem(name);
}

/** 打开页面时调用。返回 false 表示这台设备上没有能接着重试的写入 */
async function resume(store: Store, name: string, post: Post) {
  const saved = store.getItem(name);
  if (!saved) return false;
  const waiting = JSON.parse(saved) as Waiting;
  // 服务端只把键保留一天，更早的键可能已经删了，再发会重复执行
  if (Date.now() - waiting.sentAt > DAY / 2) return false;
  await send(store, name, waiting, post);
  return true;
}
// #endregion keep

const events = ['刷新', '关标签页再打开', '换一台设备'] as const;
const text = '同意报销';

/** 先发一次，响应丢了；发生 event 以后再打开页面。keptAfter 表示这种存储还剩不剩 */
async function run(keptAfter: (event: string) => boolean, event: string, draft?: string) {
  const server = createServer();
  const name = nameOf('reviewer', '02');
  const before = createStorage();
  const newKey = () => draft ?? crypto.randomUUID();
  await send(before, name, { key: newKey(), text, sentAt: Date.now() }, server.post);

  const after = keptAfter(event) ? before : createStorage();
  const resumed = await resume(after, name, server.post);
  // 没有记录可接：页面看不出发过，用户又点了一次发表
  if (!resumed) await send(after, name, { key: newKey(), text, sentAt: Date.now() }, server.post);
  return `${server.comments.length} 条`;
}

// #region demonstration
const places: [string, (event: string) => boolean, string?][] = [
  ['页面内存', () => false],
  ['sessionStorage', (event) => event === '刷新'],
  ['localStorage', (event) => event !== '换一台设备'],
  ['用服务端草稿的编号当键', () => false, 'draft-17'],
];
for (const [place, keptAfter, draft] of places) {
  const results: string[] = [];
  for (const event of events) results.push(`${event} ${await run(keptAfter, event, draft)}`);
  console.log(`${place}｜${results.join('｜')}`);
}
// #endregion demonstration
