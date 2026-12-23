import { useEffect, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import { DetailMessages, DetailSummary } from './DetailView.tsx';
import { useRequest } from './request-cache.ts';
import type { RequestCache } from './request-cache.ts';
import type { AccountId, SessionApi, SessionDetail } from './session-api.ts';
import type { SessionCache } from './session-cache.ts';
import { SessionView } from './SessionView.tsx';
import type { SessionFilter } from './view-preferences.ts';

interface WorkspaceProps {
  api: SessionApi;
  account: AccountId;
  sessions: SessionCache;
  requests: RequestCache;
  /** 一次写入有结果了 */
  onWritten: (sessions: SessionCache) => void;
  filter: SessionFilter;
  onFilter: (filter: SessionFilter) => void;
  selected: string | null;
  onSelect: (id: string) => void;
}

/** 用手写的两份缓存：列表用会话缓存，详情用请求缓存 */
export function HandwrittenWorkspace(props: WorkspaceProps): ReactElement {
  const { api, account, sessions, requests, onWritten, selected, ...view } = props;
  const state = useSyncExternalStore(sessions.subscribe, sessions.getView);
  useEffect(() => sessions.ensure(), [sessions]);

  const model = {
    ...state,
    refresh: () => void sessions.refresh(),
    setArchived: (id: string, archived: boolean) => {
      void sessions.setArchived(id, archived).then(() => {
        requests.invalidate(['detail', account, id]);
        onWritten(sessions);
      });
    },
  };
  const detail = { api, account, requests };
  return (
    <>
      <SessionView model={model} selected={selected} {...view} />
      {selected && (
        <section className="detail" aria-label="会话详情">
          <Summary {...detail} id={selected} />
          <Messages {...detail} id={selected} />
        </section>
      )}
    </>
  );
}

interface DetailProps {
  api: SessionApi;
  account: AccountId;
  requests: RequestCache;
  id: string;
}

function useDetail({ api, account, requests, id }: DetailProps) {
  return useRequest<SessionDetail>(requests, ['detail', account, id], () =>
    api.detail(account, id),
  );
}

const Summary = (props: DetailProps): ReactElement => <DetailSummary {...useDetail(props)} />;
const Messages = (props: DetailProps): ReactElement => <DetailMessages {...useDetail(props)} />;
