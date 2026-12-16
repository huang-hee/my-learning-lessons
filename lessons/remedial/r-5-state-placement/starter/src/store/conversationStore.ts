import {
  initialState,
  markAllRead,
  markRead,
  receiveMessage,
  type ConversationActions,
  type ConversationState,
} from '../model.ts';

// region starter
export interface Store<T> {
  getState: () => T;
  /** 传入一个由旧状态算出新状态的函数；新状态必须是新对象，不能改旧的 */
  setState: (update: (state: T) => T) => void;
  /** 状态变了就调用 listener；返回取消订阅的函数 */
  subscribe: (listener: () => void) => () => void;
}

// 起始版本：能读能改，但改了不通知任何人，subscribe 什么也不做。按课文第 3 步补上订阅
export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  return {
    getState: () => state,
    setState(update) {
      state = update(state);
    },
    subscribe: () => () => {},
  };
}

/**
 * 从 store 里选出一部分数据，只在选出的结果变了时重新渲染。
 * isEqual 判断两次选出的结果算不算「没变」，默认用 Object.is。
 */
export function useStore<T, S>(
  store: Store<T>,
  selector: (state: T) => S,
  isEqual: (a: S, b: S) => boolean = Object.is,
): S {
  // 起始版本：渲染时读一次，没有订阅，store 变了组件不知道；isEqual 也还没用上
  void isEqual;
  return selector(store.getState());
}
// endregion starter

// region conversation-store
export interface ConversationStore extends Store<ConversationState> {
  actions: ConversationActions;
}

export function createConversationStore(): ConversationStore {
  const store = createStore(initialState);
  const { setState } = store;
  return {
    ...store,
    actions: {
      setQuery: (query) => setState((state) => ({ ...state, query })),
      select: (id) =>
        setState((state) => ({
          ...state,
          selectedId: id,
          conversations: markRead(state.conversations, id),
        })),
      receive: (id) =>
        setState((state) => ({
          ...state,
          conversations: receiveMessage(state.conversations, id),
        })),
      markAllRead: () =>
        setState((state) => ({ ...state, conversations: markAllRead(state.conversations) })),
    },
  };
}
// endregion conversation-store
