import type { ReactElement } from 'react';
import { DetailMessages, DetailSummary } from './DetailView.tsx';
import { useQuerySessions, useSessionDetail } from './query-sessions.ts';
import type { AccountId, SessionApi } from './session-api.ts';
import { SessionView } from './SessionView.tsx';
import type { SessionFilter } from './view-preferences.ts';

interface WorkspaceProps {
  api: SessionApi;
  account: AccountId;
  filter: SessionFilter;
  onFilter: (filter: SessionFilter) => void;
  selected: string | null;
  onSelect: (id: string) => void;
}

/** 同一个页面，数据换成 TanStack Query 管 */
export function QueryWorkspace(props: WorkspaceProps): ReactElement {
  const { api, account, selected, ...view } = props;
  const model = useQuerySessions(api, account);
  return (
    <>
      <SessionView model={model} selected={selected} {...view} />
      {selected && (
        <section className="detail" aria-label="会话详情">
          <Summary api={api} account={account} id={selected} />
          <Messages api={api} account={account} id={selected} />
        </section>
      )}
    </>
  );
}

interface DetailProps {
  api: SessionApi;
  account: AccountId;
  id: string;
}

function useDetail({ api, account, id }: DetailProps) {
  const { data, error, isFetching } = useSessionDetail(api, account, id);
  return { data, error, fetching: isFetching };
}

const Summary = (props: DetailProps): ReactElement => <DetailSummary {...useDetail(props)} />;
const Messages = (props: DetailProps): ReactElement => <DetailMessages {...useDetail(props)} />;
