import { useState, useSyncExternalStore } from 'react';
import { CONVERSATIONS } from './conversations.ts';
import { DraftPanel } from './DraftPanel.tsx';
import { InboxPage } from './InboxPage.tsx';
import { renderCount, resetRenderCount } from './renderCount.ts';
import { UnreadBadge, type Message } from './UnreadBadge.tsx';
import { WaitingTimer } from './WaitingTimer.tsx';

export function App() {
  return (
    <main className="page">
      <header>
        <h1>React 自测：四个有问题的小组件</h1>
        <p className="hint">每一块下面写着怎么操作、正确的表现是什么。</p>
      </header>

      <section className="panel" aria-labelledby="draft-title">
        <h2 id="draft-title">练习 1：会话草稿</h2>
        <DraftPanel conversations={CONVERSATIONS} />
        <p className="hint">在输入框里写几个字，再切到别的会话：输入框应该是空的。</p>
      </section>

      <section className="panel" aria-labelledby="timer-title">
        <h2 id="timer-title">练习 2：等待计时</h2>
        <TimerDemo />
        <p className="hint">数字应该每秒加 1。</p>
      </section>

      <section className="panel" aria-labelledby="badge-title">
        <h2 id="badge-title">练习 3：未读数</h2>
        <BadgeDemo />
        <p className="hint">点「收到一条新消息」，未读数应该跟着加 1。</p>
      </section>

      <section className="panel" aria-labelledby="inbox-title">
        <h2 id="inbox-title">练习 4：备注和会话列表</h2>
        <InboxPage />
        <ListRenders />
        <p className="hint">在备注框里打字，会话列表的渲染次数应该不变。</p>
      </section>
    </main>
  );
}

function TimerDemo() {
  const [shown, setShown] = useState(true);
  return (
    <div className="stack">
      <label className="check">
        <input
          type="checkbox"
          checked={shown}
          onChange={(event) => setShown(event.target.checked)}
        />
        显示计时（取消勾选会卸载组件）
      </label>
      {shown && <WaitingTimer />}
    </div>
  );
}

function BadgeDemo() {
  const [messages, setMessages] = useState<Message[]>([{ id: 'm1', read: false }]);
  return (
    <div className="row">
      <UnreadBadge messages={messages} />
      <button
        type="button"
        onClick={() => setMessages((list) => [...list, { id: `m${list.length + 1}`, read: false }])}
      >
        收到一条新消息
      </button>
    </div>
  );
}

// 每秒读一次计数：读的动作本身不能让会话列表渲染
const subscribe = (notify: () => void) => {
  const id = setInterval(notify, 300);
  return () => clearInterval(id);
};

function ListRenders() {
  const count = useSyncExternalStore(subscribe, renderCount);
  return (
    <div className="row">
      <span>会话列表已渲染 {count} 次</span>
      <button type="button" onClick={resetRenderCount}>
        清零
      </button>
    </div>
  );
}
