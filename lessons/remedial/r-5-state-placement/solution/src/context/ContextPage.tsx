// Context 版的页面：各区块从 Context 读数据，不用改。
import {
  ConversationDetail,
  ConversationList,
  PageFooter,
  PageLayout,
  SearchBox,
  Toolbar,
  UnreadBadge,
} from '../components.tsx';
import { filterConversations, findConversation, unreadSummary } from '../model.ts';
import {
  ConversationProvider,
  useConversationActions,
  useConversations,
  useQuery,
  useSelectedId,
} from './ConversationContext.tsx';

// region consumers
function ContextSearchBox() {
  const query = useQuery();
  const { setQuery } = useConversationActions();
  return <SearchBox query={query} onQueryChange={setQuery} />;
}

function ContextConversationList() {
  const conversations = useConversations();
  const query = useQuery();
  const selectedId = useSelectedId();
  const { select } = useConversationActions();
  return (
    <ConversationList
      conversations={filterConversations(conversations, query)}
      selectedId={selectedId}
      onSelect={select}
    />
  );
}

function ContextUnreadBadge() {
  const { total, chats } = unreadSummary(useConversations());
  return <UnreadBadge total={total} chats={chats} />;
}

function ContextConversationDetail() {
  const conversation = findConversation(useConversations(), useSelectedId());
  return <ConversationDetail conversation={conversation} />;
}

function ContextToolbar() {
  const { receive, markAllRead } = useConversationActions();
  return <Toolbar onReceive={receive} onMarkAllRead={markAllRead} />;
}
// endregion consumers

// region page
export function ContextPage() {
  // 区块元素在这里创建，作为 children 交给 Provider：Provider 的状态变了，这些元素不会跟着重新创建
  return (
    <ConversationProvider>
      <PageLayout
        search={<ContextSearchBox />}
        list={<ContextConversationList />}
        badge={<ContextUnreadBadge />}
        detail={<ContextConversationDetail />}
        toolbar={<ContextToolbar />}
        footer={<PageFooter />}
      />
    </ConversationProvider>
  );
}
// endregion page
