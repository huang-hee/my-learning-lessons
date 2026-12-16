import { createContext, useContext, type ReactNode } from 'react';
import {
  initialState,
  type Conversation,
  type ConversationActions,
  type ConversationState,
} from '../model.ts';

// region starter
// 起始版本：只有一个 Context，值写死成初始状态，操作什么也不做。按课文第 2 步改写这个文件，
// 对外的 ConversationProvider 和四个 Hook 的名字、类型保持不变：ContextPage 用的就是它们
const ignore = () => {};
const actions: ConversationActions = {
  setQuery: ignore,
  select: ignore,
  receive: ignore,
  markAllRead: ignore,
};

const ConversationContext = createContext<ConversationState>(initialState);

export function ConversationProvider({ children }: { children: ReactNode }) {
  return <ConversationContext value={initialState}>{children}</ConversationContext>;
}

export function useQuery(): string {
  return useContext(ConversationContext).query;
}

export function useSelectedId(): string | null {
  return useContext(ConversationContext).selectedId;
}

export function useConversations(): readonly Conversation[] {
  return useContext(ConversationContext).conversations;
}

export function useConversationActions(): ConversationActions {
  return actions;
}
// endregion starter
