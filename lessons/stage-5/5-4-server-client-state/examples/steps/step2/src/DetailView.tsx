import type { ReactElement } from 'react';
import type { SessionDetail } from './session-api.ts';

export interface DetailState {
  data: SessionDetail | undefined;
  error: unknown;
  fetching: boolean;
}

/** 详情的标题。和 DetailMessages 各自取数，用的是同一份缓存 */
export function DetailSummary({ data, error, fetching }: DetailState): ReactElement {
  return (
    <header className="detail-heading">
      <h2>{data?.title ?? '会话详情'}</h2>
      <p className="meta" role="status">
        {data && `${data.archived ? '已归档' : '进行中'} · ${data.messages.length} 条消息`}
        {fetching && (data ? ' · 正在更新' : '正在读取详情')}
        {Boolean(error) &&
          !fetching &&
          (data
            ? ' · 没有读到最新的详情'
            : '没有读到这个会话，它可能已经不在了。可以从列表里另选一个。')}
      </p>
    </header>
  );
}

export function DetailMessages({ data }: DetailState): ReactElement {
  return (
    <ol className="messages" aria-label="会话消息">
      {data?.messages.map((message, index) => (
        <li key={index}>{message}</li>
      ))}
    </ol>
  );
}
