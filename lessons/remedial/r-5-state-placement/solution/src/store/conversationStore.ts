import { useRef, useSyncExternalStore } from 'react';
import {
  initialState,
  markAllRead,
  markRead,
  receiveMessage,
  type ConversationActions,
  type ConversationState,
} from '../model.ts';

// region store
export interface Store<T> {
  getState: () => T;
  /** 传入一个由旧状态算出新状态的函数；新状态必须是新对象，不能改旧的 */
  setState: (update: (state: T) => T) => void;
  /** 状态变了就调用 listener；返回取消订阅的函数 */
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState(update) {
      const next = update(state);
      if (Object.is(next, state)) return; // 没变就不通知
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
// endregion store

// region use-store
/**
 * 从 store 里选出一部分数据，只在选出的结果变了时重新渲染。
 * isEqual 判断两次选出的结果算不算「没变」，默认用 Object.is。
 */
export function useStore<T, S>(
  store: Store<T>,
  selector: (state: T) => S,
  isEqual: (a: S, b: S) => boolean = Object.is,
): S {
  // 上一次选出的结果，连同当时的状态和 selector 一起记下
  const cache = useRef<{ state: T; selector: (state: T) => S; selected: S } | null>(null);

  function getSnapshot(): S {
    const state = store.getState();
    const last = cache.current;
    // 状态和 selector 都没换：直接返回上次的结果，不重新算出一个新对象
    if (last !== null && last.state === state && last.selector === selector) return last.selected;
    const next = selector(state);
    // 状态换了，但选出的内容按 isEqual 没变：仍然返回旧的引用，React 就不会重新渲染
    const selected = last !== null && isEqual(last.selected, next) ? last.selected : next;
    cache.current = { state, selector, selected };
    return selected;
  }

  // 第三个参数给服务端渲染和注水用：store 跟着页面创建，服务端读到的也是这一份的初始状态
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
// endregion use-store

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
