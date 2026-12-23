import { QueryClient, QueryObserver } from '@tanstack/react-query';

// 数据源没有版本号：读取在开始时取快照，300 ms 后才返回
interface Row {
  id: string;
  archived: boolean;
  updatedAt: number;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const key = ['sessions'];

function createServer() {
  let rows: Row[] = [{ id: '01', archived: false, updatedAt: 1 }];
  return {
    async list(signal?: AbortSignal) {
      const response = rows;
      await wait(300);
      signal?.throwIfAborted();
      return response;
    },
    async archive() {
      await wait(50);
      rows = [{ id: '01', archived: true, updatedAt: 2 }];
      return rows[0]!;
    },
  };
}

const show = (client: QueryClient) =>
  client.getQueryData<Row[]>(key)?.[0]?.archived ? '已归档' : '进行中';

async function run(label: string, write: (client: QueryClient, server: Server) => Promise<void>) {
  const client = new QueryClient();
  const server = createServer();
  const options = {
    queryKey: key,
    queryFn: ({ signal }: { signal: AbortSignal }) => server.list(signal),
    staleTime: Infinity,
  };
  // 相当于列表组件一直在页面上
  const leave = new QueryObserver(client, options).subscribe(() => {});
  await wait(350);
  // 写入之前已经有一次读取在路上，它带着旧数据
  void client.refetchQueries({ queryKey: key });
  await write(client, server);
  const confirmed = show(client);
  await wait(700);
  console.log(`${label}｜写入刚确认 ${confirmed}，全部请求结束后 ${show(client)}`);
  leave();
  client.clear();
}
type Server = ReturnType<typeof createServer>;

// #region merge
/** 每行各有更新时间时，逐行留下较新的一份 */
const mergeRows = (old: Row[] = [], next: Row[]) =>
  next.map((row) => {
    const known = old.find((item) => item.id === row.id);
    return known && known.updatedAt > row.updatedAt ? known : row;
  });
// #endregion merge

// #region demonstration
await run('只写入结果', async (client, server) => {
  const row = await server.archive();
  client.setQueryData<Row[]>(key, [row]);
});
await run('写入前取消读取', async (client, server) => {
  await client.cancelQueries({ queryKey: key });
  const row = await server.archive();
  client.setQueryData<Row[]>(key, [row]);
});
await run('写入后让列表失效', async (client, server) => {
  const row = await server.archive();
  client.setQueryData<Row[]>(key, [row]);
  // 已经有数据，所以会取消还没回来的读取，再重新请求一次
  void client.invalidateQueries({ queryKey: key });
});
// #endregion demonstration

const older: Row[] = [{ id: '01', archived: false, updatedAt: 1 }];
const newer: Row[] = [{ id: '01', archived: true, updatedAt: 2 }];
console.log(
  `按行比较更新时间｜旧读取之后 ${mergeRows(newer, older)[0]?.archived ? '已归档' : '进行中'}`,
);
