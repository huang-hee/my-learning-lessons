import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';

export const PAGE = 80;

export type Tail = {
  start: number;
  newCount: number;
  boxRef: RefObject<HTMLElement | null>;
  onScroll: () => void;
  showEarlier: () => void;
  toEnd: () => void;
};

type State = { following: boolean; from: number; seen: number };

/** 不依赖 React 的小 store：状态只在 set 时换成新对象 */
function createStore(initial: State) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(change: Partial<State>) {
      state = { ...state, ...change };
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useTail(total: number): Tail {
  const [store] = useState(() => createStore({ following: true, from: 0, seen: 0 }));
  const { following, from, seen } = useSyncExternalStore(store.subscribe, store.get);
  const boxRef = useRef<HTMLElement>(null);
  const previous = useRef({ top: 0, height: 0, start: 0 });
  const start = following ? Math.max(0, total - PAGE) : from;

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (following) box.scrollTo({ top: box.scrollHeight });
    else if (start < previous.current.start) {
      box.scrollTo({ top: box.scrollTop + box.scrollHeight - previous.current.height });
    }
    previous.current = { top: box.scrollTop, height: box.scrollHeight, start };
  }, [following, start, total]);

  // 内容变高变矮时，只要还在跟随就回到底部
  useEffect(() => {
    const box = boxRef.current;
    const content = box?.lastElementChild;
    if (!box || !content) return;
    const observer = new ResizeObserver(() => {
      if (store.get().following) box.scrollTo({ top: box.scrollHeight });
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [store]);

  return {
    start,
    newCount: following ? 0 : total - seen,
    boxRef,
    onScroll() {
      const box = boxRef.current;
      if (!box) return;
      const goingUp = box.scrollTop < previous.current.top;
      previous.current.top = box.scrollTop;
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 8) store.set({ following: true });
      else if (goingUp && following) store.set({ following: false, from: start, seen: total });
    },
    showEarlier() {
      store.set({
        following: false,
        from: Math.max(0, start - PAGE),
        seen: following ? total : seen,
      });
      boxRef.current?.focus();
    },
    toEnd() {
      store.set({ following: true });
      boxRef.current?.focus();
    },
  };
}
