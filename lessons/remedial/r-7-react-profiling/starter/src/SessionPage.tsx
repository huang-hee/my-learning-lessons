import { useState, type FormEvent, type ReactElement } from 'react';
import { SessionDetail } from './SessionDetail.tsx';
import { SessionRow } from './SessionRow.tsx';
import { createSession, type Session } from './sessions.ts';

export interface SessionPageProps {
  initialSessions: Session[];
}

// region page-state
/** 会话列表页。起始版本：功能都对，但在标题框里打字、点选会话都会让整个列表重新渲染。 */
export function SessionPage({ initialSessions }: SessionPageProps): ReactElement {
  const [sessions, setSessions] = useState(initialSessions);
  const [selectedId, setSelectedId] = useState(initialSessions[0]?.id);
  const [title, setTitle] = useState('');

  function select(id: string) {
    setSelectedId(id);
    // 选中即已读
    setSessions(
      sessions.map((session) => ({ ...session, unread: session.id === id ? 0 : session.unread })),
    );
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = title.trim();
    if (text === '') return;
    setSessions([createSession(text), ...sessions]);
    setTitle('');
  }

  const selected = sessions.find((session) => session.id === selectedId);
  // endregion page-state
  // region page-view
  return (
    <main className="page">
      <h1>会话</h1>
      <form className="new-session" onSubmit={create}>
        <input
          aria-label="新会话标题"
          placeholder="新会话标题"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <button type="submit">新建</button>
      </form>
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
// endregion page-view
