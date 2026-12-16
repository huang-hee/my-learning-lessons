import { useState, type FormEvent, type ReactElement } from 'react';
import { SessionDetail } from './SessionDetail.tsx';
import { SessionRow } from './SessionRow.tsx';
import { createSession, type Session } from './sessions.ts';

export interface SessionPageProps {
  initialSessions: Session[];
}

// region page
export function SessionPage({ initialSessions }: SessionPageProps): ReactElement {
  const [sessions, setSessions] = useState(initialSessions);
  const [selectedId, setSelectedId] = useState(initialSessions[0]?.id);

  function select(id: string) {
    setSelectedId(id);
    // 选中即已读
    setSessions(
      sessions.map((session) => ({ ...session, unread: session.id === id ? 0 : session.unread })),
    );
  }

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
            <SessionRow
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
