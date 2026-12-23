// 一个很小的外部 store。createStore 和 useStore 的用法与 zustand 5 相同，项目里装了 zustand 时改导入就能换。
import { useSyncExternalStore } from 'react';

type Listener = () => void;
export type SetState<State> = (next: Partial<State> | ((state: State) => Partial<State>)) => void;
export type Store<State> = {
  getState: () => State;
  setState: SetState<State>;
  subscribe: (listener: Listener) => () => void;
};

export function createStore<State>(
  init: (set: SetState<State>, get: () => State) => State,
): Store<State> {
  const listeners = new Set<Listener>();
  const getState = () => state;
  const setState: SetState<State> = (next) => {
    state = { ...state, ...(typeof next === 'function' ? next(state) : next) };
    for (const listener of listeners) listener();
  };
  let state = init(setState, getState);
  return {
    getState,
    setState,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type ReadonlyStore<State> = Pick<Store<State>, 'getState' | 'subscribe'>;

/** 只在 selector 的结果变了（Object.is 比较）时重新渲染。selector 不能每次返回新对象或新数组。 */
export function useStore<State, Slice>(
  store: ReadonlyStore<State>,
  selector: (state: State) => Slice,
): Slice {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}
