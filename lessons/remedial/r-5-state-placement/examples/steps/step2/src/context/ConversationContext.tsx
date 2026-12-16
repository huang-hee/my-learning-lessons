// region imports
import { createContext, useContext, useMemo, useReducer, type ReactNode } from 'react';
import {
  initialState,
  markAllRead,
  markRead,
  receiveMessage,
  type Conversation,
  type ConversationActions,
  type ConversationState,
} from '../model.ts';
// endregion imports

// region reducer
type Action =
  | { type: 'setQuery'; query: string }
  | { type: 'select'; id: string }
  | { type: 'receive'; id: string }
  | { type: 'markAllRead' };

function reducer(state: ConversationState, action: Action): ConversationState {
  switch (action.type) {
    case 'setQuery':
      return { ...state, query: action.query };
    case 'select':
      return {
        ...state,
        selectedId: action.id,
        conversations: markRead(state.conversations, action.id),
      };
    case 'receive':
      return { ...state, conversations: receiveMessage(state.conversations, action.id) };
    case 'markAllRead':
      return { ...state, conversations: markAllRead(state.conversations) };
  }
}
// endregion reducer

// region contexts
// 一份数据一个 Context：消费者只在自己读的那个值变了时才重新渲染
// 默认值 undefined 表示「外面没有 Provider」，用来给出明确的报错
const QueryContext = createContext<string | undefined>(undefined);
const SelectedIdContext = createContext<string | null | undefined>(undefined);
const ConversationsContext = createContext<readonly Conversation[] | undefined>(undefined);
// 操作单独放：dispatch 永远是同一个函数，只用操作的组件不会因为状态变化而渲染
const ActionsContext = createContext<ConversationActions | undefined>(undefined);
// endregion contexts

// region provider
export function ConversationProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  // 只依赖 dispatch，整个生命周期里都是同一个对象
  const actions = useMemo<ConversationActions>(
    () => ({
      setQuery: (query) => dispatch({ type: 'setQuery', query }),
      select: (id) => dispatch({ type: 'select', id }),
      receive: (id) => dispatch({ type: 'receive', id }),
      markAllRead: () => dispatch({ type: 'markAllRead' }),
    }),
    [],
  );

  // children 是上层传进来的元素：这里重新渲染时它们不会跟着渲染，只有读到变化值的消费者会渲染
  return (
    <ActionsContext value={actions}>
      <ConversationsContext value={state.conversations}>
        <SelectedIdContext value={state.selectedId}>
          <QueryContext value={state.query}>{children}</QueryContext>
        </SelectedIdContext>
      </ConversationsContext>
    </ActionsContext>
  );
}
// endregion provider

// region hooks
function useRequired<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} 要在 ConversationProvider 里面使用`);
  return value;
}

export function useQuery(): string {
  return useRequired(useContext(QueryContext), 'useQuery');
}

export function useSelectedId(): string | null {
  return useRequired(useContext(SelectedIdContext), 'useSelectedId');
}

export function useConversations(): readonly Conversation[] {
  return useRequired(useContext(ConversationsContext), 'useConversations');
}

export function useConversationActions(): ConversationActions {
  return useRequired(useContext(ActionsContext), 'useConversationActions');
}
// endregion hooks
