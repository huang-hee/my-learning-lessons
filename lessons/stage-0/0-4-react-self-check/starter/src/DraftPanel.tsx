import { useState } from 'react';
import type { Conversation } from './conversations.ts';

// 练习 1：切换会话后，输入框里还是上一个会话的草稿
export function DraftPanel({ conversations }: { conversations: Conversation[] }) {
  const [activeId, setActiveId] = useState(conversations[0]!.id);
  const active = conversations.find((conversation) => conversation.id === activeId)!;

  return (
    <div className="stack">
      <div className="tabs" role="group" aria-label="会话">
        {conversations.map((conversation) => (
          <button
            key={conversation.id}
            type="button"
            aria-pressed={conversation.id === activeId}
            onClick={() => setActiveId(conversation.id)}
          >
            {conversation.title}
          </button>
        ))}
      </div>
      <DraftEditor title={active.title} />
    </div>
  );
}

function DraftEditor({ title }: { title: string }) {
  const [draft, setDraft] = useState('');
  return (
    <textarea
      aria-label={`发给「${title}」的草稿`}
      placeholder={`发给「${title}」的消息`}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
    />
  );
}
