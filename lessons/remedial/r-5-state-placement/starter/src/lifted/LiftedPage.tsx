import {
  ConversationDetail,
  ConversationList,
  PageFooter,
  PageLayout,
  SearchBox,
  Toolbar,
  UnreadBadge,
} from '../components.tsx';
import { initialConversations, unreadSummary } from '../model.ts';

// region starter
// 起始版本：数据写死成初始值，操作什么也不做。按课文第 1 步把状态放进这个组件
export function LiftedPage() {
  const summary = unreadSummary(initialConversations);
  const ignore = () => {};

  return (
    <PageLayout
      search={<SearchBox query="" onQueryChange={ignore} />}
      list={
        <ConversationList
          conversations={initialConversations}
          selectedId={null}
          onSelect={ignore}
        />
      }
      badge={<UnreadBadge total={summary.total} chats={summary.chats} />}
      detail={<ConversationDetail conversation={null} />}
      toolbar={<Toolbar onReceive={ignore} onMarkAllRead={ignore} />}
      footer={<PageFooter />}
    />
  );
}
// endregion starter
