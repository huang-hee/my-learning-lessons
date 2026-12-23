import { Suspense, useState } from 'react';
import type { ReactElement } from 'react';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQueries,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { labApi } from './api.ts';

// #region dependent
/** 依赖查询：拿到当前用户以后，才知道该读谁的会话 */
export function Dependent(): ReactElement {
  const me = useQuery({ queryKey: ['me'], queryFn: ({ signal }) => labApi.me(signal) });
  const account = me.data?.id;
  const sessions = useQuery({
    queryKey: ['lab-sessions', account],
    queryFn: ({ signal }) => labApi.sessions(account!, signal),
    enabled: account !== undefined,
  });
  return <p>{sessions.isPending ? '还没有会话' : sessions.data?.join('、')}</p>;
}
// #endregion dependent

// #region parallel
/** 并行查询：数量不固定时用 useQueries，同时发出，各自更新 */
export function Parallel(): ReactElement {
  const policies = useQueries({
    queries: ['A', 'B', 'C'].map((id) => ({
      queryKey: ['policy', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => labApi.policy(id, signal),
    })),
  });
  return <p>{policies.map((policy) => policy.data ?? '…').join('、')}</p>;
}
// #endregion parallel

// #region paginated
/** 分页：页码在键里。换页期间先显示上一页，不闪回加载状态 */
export function Paginated(): ReactElement {
  const [page, setPage] = useState(1);
  const { data, isPlaceholderData } = useQuery({
    queryKey: ['paged', page],
    queryFn: ({ signal }) => labApi.page(page, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <p style={{ opacity: isPlaceholderData ? 0.5 : 1 }}>{data?.rows.join('、') ?? '正在读取'}</p>
      <button
        disabled={isPlaceholderData || !data?.next}
        onClick={() => setPage((current) => current + 1)}
      >
        下一页
      </button>
    </>
  );
}
// #endregion paginated

// #region infinite
/** 无限列表：一个键存全部已加载的页，重新读取时从第一页起逐页重读 */
export function Infinite(): ReactElement {
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ['infinite'],
    queryFn: ({ pageParam, signal }) => labApi.page(pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => lastPage.next,
  });
  return (
    <>
      <p>{data?.pages.flatMap((page) => page.rows).join('、') ?? '正在读取'}</p>
      <button disabled={!hasNextPage || isFetchingNextPage} onClick={() => void fetchNextPage()}>
        {hasNextPage ? '加载更多' : '没有更多了'}
      </button>
      <button onClick={() => void refetch()}>重新读取</button>
    </>
  );
}
// #endregion infinite

// #region cancel
/** 取消：键变了，旧键没有组件使用，读过 signal 的请求就会取消 */
export function Search(): ReactElement {
  const [keyword, setKeyword] = useState('');
  const { data } = useQuery({
    queryKey: ['search', keyword],
    queryFn: ({ signal }) => labApi.search(keyword, signal),
    enabled: keyword !== '',
  });
  return (
    <>
      <label>
        搜索 <input value={keyword} onChange={(event) => setKeyword(event.target.value)} />
      </label>
      <p>{data ?? '没有结果'}</p>
    </>
  );
}
// #endregion cancel

// #region retry
/** 重试：默认失败后再试 3 次，间隔 1、2、4 秒。这里缩短间隔 */
export function Retry(): ReactElement {
  const { data, failureCount } = useQuery({
    queryKey: ['unstable'],
    queryFn: ({ signal }) => labApi.unstable(signal),
    retryDelay: 300,
    staleTime: Infinity,
  });
  return <p>{data ?? `正在读取，已经失败 ${failureCount} 次`}</p>;
}
// #endregion retry

// #region suspense
const policyQuery = (id: string) => ({
  queryKey: ['suspense', id],
  queryFn: ({ signal }: { signal: AbortSignal }) => labApi.policy(id, signal),
});

/** 同一个组件里连写两个 useSuspenseQuery：第一个挂起，第二个要等它完成才开始 */
function OneByOne(): ReactElement {
  const first = useSuspenseQuery(policyQuery('甲'));
  const second = useSuspenseQuery(policyQuery('乙'));
  return (
    <p>
      {first.data}、{second.data}
    </p>
  );
}

export function WithSuspense(): ReactElement {
  return (
    <Suspense fallback={<p>正在读取两份制度</p>}>
      <OneByOne />
    </Suspense>
  );
}
// #endregion suspense
