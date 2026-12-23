import { QueryClient, QueryObserver } from '@tanstack/react-query';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 详情里有归档状态。服务端先取数，100 ms 后才回应，所以归档之前发出的读取带的是旧值 */
function openDetail() {
  const server = { archived: false, requests: 0 };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  const queryKey = ['detail', '01'];
  const queryFn = async ({ signal }: { signal: AbortSignal }) => {
    server.requests += 1;
    const response = server.archived ? '已归档' : '进行中';
    await wait(100);
    signal.throwIfAborted();
    return response;
  };
  const observer = new QueryObserver(client, { queryKey, queryFn });
  const leave = observer.subscribe(() => {});
  return { server, client, observer, leave, filters: { queryKey } };
}

async function report(label: string, { server, client, observer, leave }: Detail) {
  await wait(150);
  const { data, isStale } = observer.getCurrentResult();
  console.log(`${label}｜请求 ${server.requests} 次｜${data}｜${isStale ? '过期' : '算新鲜'}`);
  leave();
  client.clear();
}
type Detail = ReturnType<typeof openDetail>;

// #region demonstration
const loaded = openDetail();
await wait(120);
void loaded.observer.refetch();
loaded.server.archived = true;
await loaded.client.invalidateQueries(loaded.filters);
await report('已经有数据，刷新途中失效', loaded);

const first = openDetail();
first.server.archived = true;
await first.client.invalidateQueries(first.filters);
await report('第一次读取途中失效', first);

const cancelled = openDetail();
cancelled.server.archived = true;
await cancelled.client.cancelQueries(cancelled.filters);
await cancelled.client.invalidateQueries(cancelled.filters);
await report('第一次读取途中，先取消再失效', cancelled);
// #endregion demonstration
