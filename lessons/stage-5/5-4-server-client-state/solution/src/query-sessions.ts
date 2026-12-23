// #region imports
import {
  queryOptions,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { Mutation, QueryClient } from '@tanstack/react-query';
import { UnknownResultError } from './session-api.ts';
import type {
  AccountId,
  ArchiveRequest,
  ListSnapshot,
  Session,
  SessionApi,
} from './session-api.ts';
import { newest } from './sessions-model.ts';
import type { RowStatus, SessionsModel } from './sessions-model.ts';
// #endregion imports

// #region keys
/** 查询键从大到小排：先账号，再是哪种数据，最后是参数 */
export const sessionKeys = {
  account: (account: AccountId) => ['sessions', account] as const,
  list: (account: AccountId) => ['sessions', account, 'list'] as const,
  detail: (account: AccountId, id: string) => ['sessions', account, 'detail', id] as const,
};
// #endregion keys

// #region queries
function listOptions(api: SessionApi, account: AccountId) {
  return queryOptions({
    queryKey: sessionKeys.list(account),
    queryFn: ({ signal }) => api.list(account, signal),
  });
}

export function useSessionDetail(api: SessionApi, account: AccountId, id: string) {
  return useQuery({
    queryKey: sessionKeys.detail(account, id),
    queryFn: ({ signal }) => api.detail(account, id, signal),
  });
}
// #endregion queries

// #region archive
type ArchiveMutation = Mutation<ListSnapshot, Error, ArchiveRequest>;
const archiveKey = (account: AccountId) => ['archive', account] as const;

function useArchive(api: SessionApi, account: AccountId) {
  const client = useQueryClient();
  const { mutate } = useMutation({
    mutationKey: archiveKey(account),
    mutationFn: (request: ArchiveRequest) => api.setArchived(account, request),
    // 没等到响应就用同一个幂等键再发；明确被拒绝的不重试
    retry: (count, error) => error instanceof UnknownResultError && count < 2,
    onSuccess: (response) => {
      // 两行的响应可能反着到，所以也比较版本。
      // 返回 undefined 表示不写：列表已经被清掉（退出登录）时，不能把它又建出来
      client.setQueryData<ListSnapshot>(
        sessionKeys.list(account),
        (old) => old && newest(old, response),
      );
    },
    // 返回 Promise：重新读完之前，这次写入一直算「待确认」
    onSettled: async () => {
      const filters = { queryKey: sessionKeys.account(account) };
      // 第一次读取还没回来时，失效会沿用那次旧读取，所以先取消
      await client.cancelQueries(filters);
      await client.invalidateQueries(filters);
    },
  });

  return (id: string, archived: boolean) => {
    const busy = client.isMutating({
      mutationKey: archiveKey(account),
      predicate: (mutation) => (mutation as ArchiveMutation).state.variables?.id === id,
    });
    if (busy === 0) mutate({ id, archived, key: crypto.randomUUID() });
  };
}
// #endregion archive

// #region row-status
interface LatestWrite {
  id: string;
  archived: boolean;
  /** 已经确认生效时是 null */
  status: RowStatus | null;
}

function toWrite({ state }: ArchiveMutation): LatestWrite {
  const { status, failureCount, error, variables } = state;
  const step = {
    idle: null,
    success: null,
    pending: failureCount > 0 ? ('checking' as const) : ('sending' as const),
    error: error instanceof UnknownResultError ? ('unknown' as const) : ('failed' as const),
  }[status];
  return { id: variables?.id ?? '', archived: variables?.archived ?? false, status: step };
}
// #endregion row-status

// #region merge-writes
/** 把每行最近一次写入叠加上去。readOk 表示最近一次读取列表是成功的 */
function mergeWrites(list: readonly Session[], writes: readonly LatestWrite[], readOk: boolean) {
  // 后发生的写入排在后面，同一行只留最后一次
  const latest = new Map(writes.map((write) => [write.id, write]));
  const status = new Map<string, RowStatus>();
  const rows = list.map((row) => {
    const write = latest.get(row.id);
    if (!write?.status) return row;
    let step: RowStatus = write.status;
    // 重试用完了还是没有响应：onSettled 已经重新读过列表，读成功了就以它为准
    if (step === 'unknown' && readOk) {
      if (row.archived === write.archived) return row;
      step = 'failed';
    }
    status.set(row.id, step);
    return step === 'failed' ? row : { ...row, archived: write.archived };
  });
  return { rows, status };
}
// #endregion merge-writes

// #region use-sessions
export function useQuerySessions(api: SessionApi, account: AccountId): SessionsModel {
  const list = useQuery(listOptions(api, account));
  const setArchived = useArchive(api, account);
  const writes = useMutationState({
    filters: { mutationKey: archiveKey(account) },
    select: (mutation) => toWrite(mutation as ArchiveMutation),
  });
  return {
    snapshot: list.data ?? null,
    ...mergeWrites(list.data?.rows ?? [], writes, !list.isError),
    refreshing: list.isFetching,
    readError: list.isError,
    refresh: () => void list.refetch(),
    setArchived,
  };
}
// #endregion use-sessions

// #region forget
/** 退出登录：删掉这个账号的数据和写入记录。还没回来的读取会一起取消 */
export function forgetAccount(client: QueryClient, account: AccountId) {
  client.removeQueries({ queryKey: sessionKeys.account(account) });
  const mutations = client.getMutationCache();
  for (const mutation of mutations.findAll({ mutationKey: archiveKey(account) })) {
    mutations.remove(mutation);
  }
}
// #endregion forget
