import { QueryClient, QueryObserver } from '@tanstack/react-query';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const key = ['title'];

async function run(label: string, optimistic: (client: QueryClient) => void | Promise<void>) {
  const client = new QueryClient();
  // 写入要 500 ms 才执行，这期间读到的都是旧值；每次读取 100 ms
  const queryFn = async ({ signal }: { signal: AbortSignal }) => {
    await wait(100);
    signal.throwIfAborted();
    return '进行中';
  };
  const leave = new QueryObserver(client, { queryKey: key, queryFn }).subscribe(() => {});
  await wait(150);
  const show = () => client.getQueryData<string>(key);

  void client.refetchQueries({ queryKey: key });
  await optimistic(client);
  const clicked = show();
  await wait(150);
  const afterOldRead = show();
  await client.refetchQueries({ queryKey: key });
  console.log(`${label}｜刚点完 ${clicked}｜之前的读取回来 ${afterOldRead}｜又刷新一次 ${show()}`);
  leave();
  client.clear();
}

// #region demonstration
await run('直接写缓存', (client) => {
  client.setQueryData(key, '已归档');
});
await run('先取消读取', async (client) => {
  await client.cancelQueries({ queryKey: key });
  client.setQueryData(key, '已归档');
});
await run('先写再取消', async (client) => {
  client.setQueryData(key, '已归档');
  await client.cancelQueries({ queryKey: key });
});
// #endregion demonstration
