import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { UnknownResultError } from './session-api.ts';
import type { AccountId, ArchiveRequest, ListSnapshot, SessionApi } from './session-api.ts';
import type { RowStatus, SessionsModel } from './sessions-model.ts';

export const sessionKeys = {
  list: (account: AccountId) => [{ account, kind: 'list' }] as const,
  detail: (account: AccountId, id: string) => [{ account, kind: 'detail', id }] as const,
};
const writeKey = (account: AccountId) => ['write', account] as const;

/** 还在等结果的写入：每一行的目标状态 */
function pendingTargets(client: QueryClient, account: AccountId) {
  const targets = new Map<string, boolean>();
  const mutations = client.getMutationCache().findAll({ mutationKey: writeKey(account) });
  for (const { state } of mutations) {
    const request = state.variables as ArchiveRequest | undefined;
    if (request && state.status === 'pending') targets.set(request.id, request.archived);
  }
  return targets;
}

const patch = (list: ListSnapshot, targets: ReadonlyMap<string, boolean>): ListSnapshot => ({
  ...list,
  rows: list.rows.map((row) => ({ ...row, archived: targets.get(row.id) ?? row.archived })),
});

export function useSessionDetail(api: SessionApi, account: AccountId, id: string) {
  return useQuery({
    queryKey: sessionKeys.detail(account, id),
    queryFn: ({ signal }) => api.detail(account, id, signal),
  });
}

/** 目标状态直接写进缓存。后台读取回来时，把还没有结果的目标再补上去 */
export function useQuerySessions(api: SessionApi, account: AccountId): SessionsModel {
  const client = useQueryClient();
  const queryKey = sessionKeys.list(account);
  const list = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      patch(await api.list(account, signal), pendingTargets(client, account)),
  });
  const { mutate } = useMutation({
    mutationKey: writeKey(account),
    mutationFn: (request: ArchiveRequest) => api.setArchived(account, request),
    retry: (count, error) => error instanceof UnknownResultError && count < 3,
    async onMutate({ id, archived }) {
      await client.cancelQueries({ queryKey });
      const old = client.getQueryData<ListSnapshot>(queryKey);
      if (old) client.setQueryData(queryKey, patch(old, new Map([[id, archived]])));
      return { before: old?.rows.find((row) => row.id === id)?.archived };
    },
    onError(error, { id }, context) {
      if (error instanceof UnknownResultError || context?.before === undefined) return;
      const old = client.getQueryData<ListSnapshot>(queryKey);
      if (old) client.setQueryData(queryKey, patch(old, new Map([[id, context.before]])));
    },
    onSettled: (_data, _error, { id }) => {
      // resetQueries 会丢掉旧详情和在途的读取，重新读一次
      void client.resetQueries({ queryKey: sessionKeys.detail(account, id) });
      void client.invalidateQueries({ queryKey });
    },
  });

  const writes = useMutationState({
    filters: { mutationKey: writeKey(account) },
    select: ({ state }) => ({
      request: state.variables as ArchiveRequest,
      state: state.status,
      retrying: state.failureCount > 0,
      unknown: state.error instanceof UnknownResultError,
    }),
  });
  const status = new Map<string, RowStatus>();
  for (const { request, state, retrying, unknown } of writes) {
    status.delete(request.id);
    const row = list.data?.rows.find((item) => item.id === request.id);
    if (state === 'pending') status.set(request.id, retrying ? 'checking' : 'sending');
    if (state !== 'error') continue;
    if (!unknown) status.set(request.id, 'failed');
    else if (list.isFetching || list.isError) status.set(request.id, 'unknown');
    else if (row?.archived !== request.archived) status.set(request.id, 'failed');
  }

  return {
    snapshot: list.data ?? null,
    rows: list.data?.rows ?? [],
    refreshing: list.isFetching,
    readError: list.isError,
    status,
    refresh: () => void client.refetchQueries({ queryKey }),
    setArchived(id, archived) {
      if (pendingTargets(client, account).has(id)) return;
      mutate({ id, archived, key: `${account}-${id}-${Date.now()}-${Math.random()}` });
    },
  };
}

export function forgetAccount(client: QueryClient, account: AccountId) {
  client.removeQueries({ queryKey: [{ account }] });
  const mutations = client.getMutationCache();
  mutations.findAll({ mutationKey: writeKey(account) }).forEach((item) => mutations.remove(item));
}
