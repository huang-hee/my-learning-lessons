import type { ReactElement } from 'react';
import { useRenderLog } from './renderLog.ts';
import type { Session } from './sessions.ts';

/** 右侧的会话详情。页面已经写好，不用改。 */
export function SessionDetail({ session }: { session: Session | undefined }): ReactElement {
  useRenderLog('SessionDetail', 'detail');
  if (session === undefined) {
    return (
      <section className="detail" aria-label="会话详情">
        <p className="detail__empty">选一个会话查看详情</p>
      </section>
    );
  }
  return (
    <section className="detail" aria-label="会话详情">
      <h2>{session.title}</h2>
      <p className="detail__preview">{session.preview}</p>
      <p className="detail__unread">
        {session.unread > 0 ? `${session.unread} 条未读` : '没有未读消息'}
      </p>
    </section>
  );
}
