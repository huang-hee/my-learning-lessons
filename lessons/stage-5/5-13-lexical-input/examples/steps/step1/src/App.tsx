import { useState } from 'react';
import { draftKey } from './platform/draft-key.ts';
import { Composer, type OutgoingMessage } from './session/Composer.tsx';
import './style.css';

const ACCOUNT = 'lin';
const sessions = [
  { id: 'hangzhou', name: '杭州出差核对' },
  { id: 'party', name: '年会报销' },
];

/** 模拟目录在别处被改动，用来观察引用怎样失效 */
const drills = [
  ['差旅制度 v2 改名', 'rename'],
  ['删除差旅制度 v1', 'delete'],
  ['收回福利制度的权限', 'forbid'],
  ['全部恢复', 'reset'],
] as const;

export function App() {
  const [current, setCurrent] = useState(sessions[0]!.id);
  const [sent, setSent] = useState<Record<string, OutgoingMessage>>({});
  const [sending, setSending] = useState<readonly string[]>([]);
  const [drill, setDrill] = useState('');
  const message = sent[current];

  return (
    <main>
      <header className="page-heading">
        <p>Agent 工作台 · 差旅管理</p>
        <h1>差旅制度核对</h1>
        <nav aria-label="会话">
          {sessions.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              aria-current={id === current ? 'page' : undefined}
              onClick={() => setCurrent(id)}
            >
              {name}
            </button>
          ))}
        </nav>
      </header>
      <div className="workspace">
        <section className="panel" aria-label="编写">
          <h2>{sessions.find(({ id }) => id === current)!.name}</h2>
          {/* 换会话就换一个编辑器：撤销历史、菜单和附件都不会串。正在发送的那个先藏起来，发完再拿掉 */}
          {sessions
            .filter(({ id }) => id === current || sending.includes(id))
            .map(({ id }) => (
              <div key={id} hidden={id !== current}>
                <Composer
                  draftKey={draftKey(ACCOUNT, 'chat', id)}
                  sessions={sessions}
                  switchTo={setCurrent}
                  onSending={(busy) =>
                    setSending((ids) => (busy ? [...ids, id] : ids.filter((one) => one !== id)))
                  }
                  onSend={(next) => setSent((messages) => ({ ...messages, [id]: next }))}
                />
              </div>
            ))}
        </section>
        <section className="panel" aria-label="发出的请求">
          <h2>发出的请求</h2>
          {message ? (
            <>
              <p className="sent-text">{message.text}</p>
              <pre>{JSON.stringify(message, null, 2)}</pre>
            </>
          ) : (
            <p className="hint">发送之后，这里显示交给服务端的内容。</p>
          )}
        </section>
        <section className="panel drills" aria-label="目录变化演练">
          <h2>目录变化演练</h2>
          <div>
            {drills.map(([name, action]) => (
              <button
                key={action}
                type="button"
                onClick={() =>
                  void fetch(`/api/drill/${action}`, { method: 'POST' }).then(
                    () => setDrill(`${name}：已生效，发送时会查出来。`),
                    () => setDrill('没有连上服务端。'),
                  )
                }
              >
                {name}
              </button>
            ))}
          </div>
          <p role="status">{drill}</p>
        </section>
      </div>
    </main>
  );
}
