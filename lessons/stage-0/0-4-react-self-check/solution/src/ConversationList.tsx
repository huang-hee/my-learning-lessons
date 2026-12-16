import type { Conversation } from './conversations.ts';
import { countRender } from './renderCount.ts';

// 这个组件不用改：假设它要渲染几百个会话，每次渲染都很慢
export function ConversationList({
  conversations,
  onOpen,
}: {
  conversations: Conversation[];
  onOpen: (id: string) => void;
}) {
  countRender();
  return (
    <ul className="list">
      {conversations.map((conversation) => (
        <li key={conversation.id}>
          <button type="button" onClick={() => onOpen(conversation.id)}>
            {conversation.title}
          </button>
        </li>
      ))}
    </ul>
  );
}
