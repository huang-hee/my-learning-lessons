import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';

interface Row {
  id: string;
  archived: boolean;
}
interface Page {
  rows: Row[];
  next: string | null;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 只列出进行中的会话，每页 3 条
function createServer() {
  const rows: Row[] = Array.from({ length: 7 }, (_, i) => ({ id: `0${i + 1}`, archived: false }));
  const active = () => rows.filter((row) => !row.archived);
  return {
    archive(id: string) {
      rows.find((row) => row.id === id)!.archived = true;
    },
    byOffset(offset: number): Page {
      const page = active().slice(offset, offset + 3);
      return { rows: page, next: active().length > offset + 3 ? String(offset + 3) : null };
    },
    byCursor(after: string): Page {
      const rest = active().filter((row) => row.id > after);
      return { rows: rest.slice(0, 3), next: rest.length > 3 ? rest[2]!.id : null };
    },
  };
}

type Kind = 'offset' | 'cursor';
const key = ['sessions', 'reviewer', 'list', { filter: 'active' }];

async function run(kind: Kind) {
  const server = createServer();
  const client = new QueryClient();
  // #region infinite
  const observer = new InfiniteQueryObserver(client, {
    queryKey: key,
    queryFn: ({ pageParam }) =>
      Promise.resolve(
        kind === 'offset' ? server.byOffset(Number(pageParam)) : server.byCursor(pageParam),
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.next,
    staleTime: Infinity,
  });
  // #endregion infinite
  const leave = observer.subscribe(() => {});
  const ids = () =>
    observer
      .getCurrentResult()
      .data?.pages.map((page) => page.rows.map((row) => row.id).join(' '))
      .join(' | ');
  await wait(10);

  // #region optimistic
  // 只改行，不动 pages 的层次和 pageParams
  client.setQueryData<InfiniteData<Page, string>>(
    key,
    (old) =>
      old && {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          rows: page.rows.filter((row) => row.id !== '02'),
        })),
      },
  );
  // #endregion optimistic
  server.archive('02');
  console.log(`${kind}｜归档 02 之后：${ids()}`);
  await observer.fetchNextPage();
  console.log(`${kind}｜再读下一页：${ids()}`);
  await client.invalidateQueries({ queryKey: key });
  console.log(`${kind}｜让列表失效：${ids()}`);
  leave();
}

await run('offset');
await run('cursor');
