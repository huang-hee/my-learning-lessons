import type { ReactElement } from 'react';
import { useMountLog, useRenderLog } from './renderLog.ts';
import type { Session } from './sessions.ts';

// region row-props
export interface SessionRowProps {
  session: Session;
  selected: boolean;
  /** 点击这一行时调用，参数是这一行的会话 id */
  onSelect: (id: string) => void;
}
// endregion row-props

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Shanghai',
});

/** 会话列表的一行。页面已经写好，不用改；每次渲染都会上报，判题按它数渲染次数。 */
export function SessionRow({ session, selected, onSelect }: SessionRowProps): ReactElement {
  useRenderLog('SessionRow', session.id);
  useMountLog('SessionRow', session.id);
  return (
    <li data-session-id={session.id}>
      <button
        type="button"
        className="row"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(session.id)}
      >
        <span className="row__avatar" aria-hidden="true">
          {session.title.slice(0, 1)}
        </span>
        <span className="row__main">
          <span className="row__title">{session.title}</span>
          <span className="row__preview">{session.preview}</span>
        </span>
        <span className="row__meta">
          <time dateTime={new Date(session.updatedAt).toISOString()}>
            {timeFormat.format(session.updatedAt)}
          </time>
          {session.unread > 0 && (
            <span className="row__badge" aria-label={`${session.unread} 条未读`}>
              {session.unread}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}
