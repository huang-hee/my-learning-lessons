// 会话列表的数据和纯函数，三版共用，不用改。
// 函数都不修改传入的数组；没有变化时原样返回同一个数组，组件才能靠引用判断「没变」。

export interface Conversation {
  id: string;
  title: string;
  unread: number;
}

/** 页面的全部状态：搜索词、选中项、会话（每个会话带未读数）。筛选结果和未读总数都由它们算出来。 */
export interface ConversationState {
  query: string;
  selectedId: string | null;
  conversations: readonly Conversation[];
}

/** 页面能做的操作，Context 版和 store 版对外提供的都是这一组。 */
export interface ConversationActions {
  setQuery: (query: string) => void;
  /** 选中一个会话，同时把它的未读清零 */
  select: (id: string) => void;
  /** 模拟这个会话收到一条新消息：未读加一 */
  receive: (id: string) => void;
  markAllRead: () => void;
}

export interface UnreadSummary {
  /** 未读消息总数 */
  total: number;
  /** 有未读消息的会话数 */
  chats: number;
}

export const initialConversations: readonly Conversation[] = [
  { id: 'review', title: '产品评审', unread: 2 },
  { id: 'weekly', title: '前端周会', unread: 3 },
  { id: 'agent', title: 'Agent 服务排障', unread: 0 },
  { id: 'design', title: '设计稿走查', unread: 1 },
  { id: 'report', title: '周报汇总', unread: 0 },
];

export const initialState: ConversationState = {
  query: '',
  selectedId: null,
  conversations: initialConversations,
};

/** 标题里包含搜索词的会话，不区分大小写；搜索词为空时返回全部。 */
export function filterConversations(
  conversations: readonly Conversation[],
  query: string,
): readonly Conversation[] {
  const keyword = query.trim().toLowerCase();
  if (keyword === '') return conversations;
  return conversations.filter((item) => item.title.toLowerCase().includes(keyword));
}

export function findConversation(
  conversations: readonly Conversation[],
  id: string | null,
): Conversation | null {
  return conversations.find((item) => item.id === id) ?? null;
}

export function markRead(conversations: readonly Conversation[], id: string) {
  const target = findConversation(conversations, id);
  if (target === null || target.unread === 0) return conversations;
  return conversations.map((item) => (item === target ? { ...item, unread: 0 } : item));
}

export function receiveMessage(conversations: readonly Conversation[], id: string) {
  return conversations.map((item) =>
    item.id === id ? { ...item, unread: item.unread + 1 } : item,
  );
}

export function markAllRead(conversations: readonly Conversation[]) {
  if (conversations.every((item) => item.unread === 0)) return conversations;
  return conversations.map((item) => (item.unread === 0 ? item : { ...item, unread: 0 }));
}

/** 每次调用都返回一个新对象：在 store 的 selector 里用它，就是「selector 返回新对象」的情形。 */
export function unreadSummary(conversations: readonly Conversation[]): UnreadSummary {
  let total = 0;
  let chats = 0;
  for (const item of conversations) {
    total += item.unread;
    if (item.unread > 0) chats += 1;
  }
  return { total, chats };
}
