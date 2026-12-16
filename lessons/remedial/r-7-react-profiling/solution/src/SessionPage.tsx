import { memo, useCallback, useState, type FormEvent, type ReactElement } from 'react';
import { SessionDetail } from './SessionDetail.tsx';
import { SessionRow } from './SessionRow.tsx';
import { createSession, type Session } from './sessions.ts';

export interface SessionPageProps {
  initialSessions: Session[];
}

// region memo-row
// 在模块顶层包一次：写在组件里，每次渲染都会得到一个新的组件类型，整行会被卸载重建
const MemoSessionRow = memo(SessionRow);
// endregion memo-row

// region page
export function SessionPage({ initialSessions }: SessionPageProps): ReactElement {
  const [sessions, setSessions] = useState(initialSessions);
  const [selectedId, setSelectedId] = useState(initialSessions[0]?.id);

  // region stable-handlers
  // 不读这次渲染的 state，依赖为空：整个生命周期里都是同一个函数，memo 比较 onSelect 时才相等
  const select = useCallback((id: string) => {
    setSelectedId(id);
    setSessions((current) => markRead(current, id));
  }, []);
  // endregion stable-handlers

  // 只传给没有 memo 的表单，每次渲染换一个新函数不影响什么，不用包
  function create(title: string) {
    setSessions([createSession(title), ...sessions]);
  }

  const selected = sessions.find((session) => session.id === selectedId);
  return (
    <main className="page">
      <h1>会话</h1>
      <NewSessionForm onCreate={create} />
      <div className="layout">
        <ul className="session-list" aria-label="会话列表">
          {sessions.map((session) => (
            <MemoSessionRow
              key={session.id}
              session={session}
              selected={session.id === selectedId}
              onSelect={select}
            />
          ))}
        </ul>
        <SessionDetail session={selected} />
      </div>
    </main>
  );
}
// endregion page

// region mark-read
/** 把一个会话标成已读。只替换变了的那一个，其余会话还是原来的对象，memo 比较时才相等。 */
function markRead(sessions: Session[], id: string): Session[] {
  return sessions.map((session) =>
    session.id === id && session.unread > 0 ? { ...session, unread: 0 } : session,
  );
}
// endregion mark-read

// region form
/** 标题输入框自己管自己的 state：打字只让这个表单重新渲染，列表不受影响。 */
function NewSessionForm({ onCreate }: { onCreate: (title: string) => void }): ReactElement {
  const [title, setTitle] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = title.trim();
    if (text === '') return;
    onCreate(text);
    setTitle('');
  }

  return (
    <form className="new-session" onSubmit={submit}>
      <input
        aria-label="新会话标题"
        placeholder="新会话标题"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <button type="submit">新建</button>
    </form>
  );
}
// endregion form
