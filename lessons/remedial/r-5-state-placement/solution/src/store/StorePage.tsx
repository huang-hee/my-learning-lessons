// store 版的页面：各区块用 selector 从 store 里选数据，不用改。
import { createContext, useContext, useState } from 'react';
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
  unreadSummary,
  type ConversationState,
} from '../model.ts';
import { createConversationStore, useStore, type ConversationStore } from './conversationStore.ts';
import { shallowEqual } from './shallowEqual.ts';

// region store-context
// Context 里放的是 store 本身，不是状态：store 对象从创建到卸载都不变，读它的组件不会因此渲染
const StoreContext = createContext<ConversationStore | undefined>(undefined);

function useConversationStore<S>(
  selector: (state: ConversationState) => S,
  isEqual?: (a: S, b: S) => boolean,
): S {
  const store = useContext(StoreContext);
  if (store === undefined) throw new Error('useConversationStore 要在 StorePage 里面使用');
  return useStore(store, selector, isEqual);
}

function useActions() {
  const store = useContext(StoreContext);
  if (store === undefined) throw new Error('useActions 要在 StorePage 里面使用');
  return store.actions;
}
// endregion store-context

// region select-query
function StoreSearchBox() {
  const query = useConversationStore((state) => state.query);
  const { setQuery } = useActions();
  return <SearchBox query={query} onQueryChange={setQuery} />;
}

function StoreConversationList() {
  const conversations = useConversationStore((state) => state.conversations);
  const query = useConversationStore((state) => state.query);
  const selectedId = useConversationStore((state) => state.selectedId);
  const { select } = useActions();
  return (
    <ConversationList
      conversations={filterConversations(conversations, query)}
      selectedId={selectedId}
      onSelect={select}
    />
  );
}
// endregion select-query

// region select-derived
function StoreUnreadBadge() {
  // unreadSummary 每次都返回新对象：要靠 shallowEqual 判断「内容没变」
  const { total, chats } = useConversationStore(
    (state) => unreadSummary(state.conversations),
    shallowEqual,
  );
  return <UnreadBadge total={total} chats={chats} />;
}

function StoreConversationDetail() {
  // 选出的是数组里的那个会话对象：别的会话变了，它的引用不变
  const conversation = useConversationStore((state) =>
    findConversation(state.conversations, state.selectedId),
  );
  return <ConversationDetail conversation={conversation} />;
}

function StoreToolbar() {
  const { receive, markAllRead } = useActions();
  return <Toolbar onReceive={receive} onMarkAllRead={markAllRead} />;
}
// endregion select-derived

// region page
export function StorePage() {
  // 每个页面实例一个 store：服务端每个请求、每个测试都拿到自己的一份，互不影响
  const [store] = useState(createConversationStore);
  return (
    <StoreContext value={store}>
      <PageLayout
        search={<StoreSearchBox />}
        list={<StoreConversationList />}
        badge={<StoreUnreadBadge />}
        detail={<StoreConversationDetail />}
        toolbar={<StoreToolbar />}
        footer={<PageFooter />}
      />
    </StoreContext>
  );
}
// endregion page
