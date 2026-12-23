// #region imports
import { useQuery } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import type { AccountId, SessionApi } from './session-api.ts';
import type { SessionsModel } from './sessions-model.ts';
// #endregion imports

// #region keys
/** 键里还没有账号和会话 */
export const sessionKeys = {
  list: () => ['sessions', 'list'] as const,
  detail: () => ['sessions', 'detail'] as const,
};
// #endregion keys

// #region queries
export function useSessionDetail(api: SessionApi, account: AccountId, id: string) {
  return useQuery({
    queryKey: sessionKeys.detail(),
    queryFn: () => api.detail(account, id),
  });
}
// #endregion queries

// #region archive
// #endregion archive

// #region row-status
// #endregion row-status

// #region merge-writes
// #endregion merge-writes

// #region use-sessions
export function useQuerySessions(api: SessionApi, account: AccountId): SessionsModel {
  const list = useQuery({ queryKey: sessionKeys.list(), queryFn: () => api.list(account) });
  return {
    snapshot: list.data ?? null,
    rows: list.data?.rows ?? [],
    refreshing: list.isFetching,
    readError: list.isError,
    status: new Map(),
    refresh: () => void list.refetch(),
    setArchived: () => {},
  };
}
// #endregion use-sessions

// #region forget
export function forgetAccount(client: QueryClient, account: AccountId) {
  void client;
  void account;
}
// #endregion forget
