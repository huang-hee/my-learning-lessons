import { QueryClient, QueryObserver } from '@tanstack/react-query';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const accountKey = ['sessions', 'reviewer'];
const listKey = [...accountKey, 'list'];
let archived = 1;

// #region open-tab
type Message = { type: 'sessions-changed' } | { type: 'signed-out' };

function openTab() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const channel = new BroadcastChannel('sessions');
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    // 只传「哪类数据变了」，数据由各个标签页自己带着登录身份去读
    if (data.type === 'sessions-changed') void client.invalidateQueries({ queryKey: accountKey });
    if (data.type === 'signed-out') client.clear();
  };
  return { client, tell: (message: Message) => channel.postMessage(message), channel };
}
// #endregion open-tab

const first = openTab();
const second = openTab();
const options = {
  queryKey: listKey,
  queryFn: async () => {
    const response = `${archived} 条已归档`;
    await wait(30);
    return response;
  },
};
const stops = [first, second].map((tab) =>
  new QueryObserver(tab.client, options).subscribe(() => {}),
);
const print = (label: string) => {
  const read = (tab: typeof first) => tab.client.getQueryData<string>(listKey) ?? '没有数据';
  console.log(`${label}｜标签页一：${read(first)}，标签页二：${read(second)}`);
};
await wait(60);
print('都打开了列表');

// #region sync
archived = 2;
void first.client.invalidateQueries({ queryKey: accountKey });
first.tell({ type: 'sessions-changed' });
// #endregion sync
await wait(100);
print('标签页一归档了一条');

// #region sign-out
stops.forEach((stop) => stop());
// 标签页二还有一次读取在路上，清空时会一起取消
const lateRead = second.client.query({ ...options, staleTime: 0 });
lateRead.catch(() => {});
first.client.clear();
first.tell({ type: 'signed-out' });
// #endregion sign-out
await wait(100);
print('标签页一退出登录');
first.channel.close();
second.channel.close();
