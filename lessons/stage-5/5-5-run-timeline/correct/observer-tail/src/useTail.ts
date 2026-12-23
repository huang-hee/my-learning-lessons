import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from 'react';

export const PAGE = 100;

export type Tail = {
  start: number;
  newCount: number;
  boxRef: RefObject<HTMLElement | null>;
  onScroll: () => void;
  showEarlier: () => void;
  toEnd: () => void;
};

type State = { mode: 'follow' } | { mode: 'paused'; first: number; seen: number };
type Action = { type: 'follow' } | { type: 'pause' | 'earlier'; total: number };

const firstOf = (state: State, total: number) =>
  state.mode === 'follow' ? Math.max(0, total - PAGE) : state.first;

function reduce(state: State, action: Action): State {
  if (action.type === 'follow') return state.mode === 'follow' ? state : { mode: 'follow' };
  const { total } = action;
  const first = firstOf(state, total);
  if (action.type === 'pause') {
    return state.mode === 'paused' ? state : { mode: 'paused', first, seen: total };
  }
  const seen = state.mode === 'paused' ? state.seen : total;
  return { mode: 'paused', first: Math.max(0, first - PAGE), seen };
}

export function useTail(total: number): Tail {
  const [state, dispatch] = useReducer(reduce, { mode: 'follow' });
  const boxRef = useRef<HTMLElement>(null);
  /** 在上方补出更早的行之前，离内容底部有多远 */
  const fromBottom = useRef<number | null>(null);
  const lastTop = useRef(0);
  const following = useRef(true);
  const start = firstOf(state, total);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    following.current = state.mode === 'follow';
    if (fromBottom.current !== null) {
      box.scrollTop = box.scrollHeight - fromBottom.current;
      fromBottom.current = null;
    } else if (state.mode === 'follow') {
      box.scrollTo({ top: box.scrollHeight });
    }
    lastTop.current = box.scrollTop;
  });

  // 展开、折叠只改动里面的节点和 hidden 属性，看着它们就知道高度要变
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new MutationObserver(() => {
      if (!following.current) return;
      box.scrollTop = box.scrollHeight;
      lastTop.current = box.scrollTop;
    });
    observer.observe(box, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
    return () => observer.disconnect();
  }, []);

  return {
    start,
    newCount: state.mode === 'paused' ? total - state.seen : 0,
    boxRef,
    onScroll() {
      const box = boxRef.current;
      if (!box) return;
      const left = box.scrollHeight - box.clientHeight - box.scrollTop;
      if (left <= 1) dispatch({ type: 'follow' });
      else if (box.scrollTop < lastTop.current) dispatch({ type: 'pause', total });
      lastTop.current = box.scrollTop;
    },
    showEarlier() {
      const box = boxRef.current;
      if (!box) return;
      fromBottom.current = box.scrollHeight - box.scrollTop;
      dispatch({ type: 'earlier', total });
      box.focus();
    },
    toEnd() {
      dispatch({ type: 'follow' });
      boxRef.current?.focus();
    },
  };
}
