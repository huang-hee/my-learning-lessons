// region imports
import { useState } from 'react';
import {
  ConversationDetail,
  ConversationList,
  PageFooter,
  PageLayout,
  SearchBox,
  Toolbar,
  UnreadBadge,
} from '../components.tsx';
import {
  filterConversations,
  findConversation,
  initialConversations,
  markAllRead,
  markRead,
  receiveMessage,
  unreadSummary,
} from '../model.ts';
// endregion imports

// region lifted-state
// 第 1 版：状态提升。三份状态放在用到它们的组件的最近公共父组件里，用 props 往下传
export function LiftedPage() {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [conversations, setConversations] = useState(initialConversations);

  // 筛选结果、选中的会话、未读总数都能由上面三份状态算出来：渲染时算，不另存一份
  const visible = filterConversations(conversations, query);
  const selected = findConversation(conversations, selectedId);
  const summary = unreadSummary(conversations);

  function select(id: string) {
    setSelectedId(id);
    setConversations((current) => markRead(current, id));
  }
  // endregion lifted-state

  // region lifted-render
  return (
    <PageLayout
      search={<SearchBox query={query} onQueryChange={setQuery} />}
      list={<ConversationList conversations={visible} selectedId={selectedId} onSelect={select} />}
      badge={<UnreadBadge total={summary.total} chats={summary.chats} />}
      detail={<ConversationDetail conversation={selected} />}
      toolbar={
        <Toolbar
          onReceive={(id) => setConversations((current) => receiveMessage(current, id))}
          onMarkAllRead={() => setConversations(markAllRead)}
        />
      }
      footer={<PageFooter />}
    />
  );
}
// endregion lifted-render
