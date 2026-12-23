import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

// region tail-types
/** 一次多渲染多少行 */
export const PAGE = 100;

export type Tail = {
  /** 从第几行开始渲染，前面的先不渲染 */
  start: number;
  /** 离开底部之后又来了几行 */
  newCount: number;
  /** 挂在滚动容器上 */
  boxRef: RefObject<HTMLElement | null>;
  onScroll: () => void;
  showEarlier: () => void;
  toEnd: () => void;
};
// endregion tail-types

// region tail-state
/** 一共 total 行，只渲染最近的一段；停在底部时跟着新内容走，用户往上滚就停下 */
export function useTail(total: number): Tail {
  // null 表示跟随；离开底部时记下当时从第几行开始渲染、一共有几行
  const [held, setHeld] = useState<{ start: number; seen: number } | null>(null);
  const start = held ? held.start : Math.max(0, total - PAGE);
  const boxRef = useRef<HTMLElement>(null);
  const lastTop = useRef(0);
  /** 在上方补出更早的行之前，内容有多高 */
  const heightBefore = useRef<number | null>(null);
  // endregion tail-state

  // region tail-effect
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (heightBefore.current !== null) {
      box.scrollTop += box.scrollHeight - heightBefore.current;
      heightBefore.current = null;
    } else if (!held) {
      box.scrollTop = box.scrollHeight;
    }
    lastTop.current = box.scrollTop;
  });
  // endregion tail-effect

  // region tail-resize
  /** 展开一行只有那一行重新渲染，这个组件不知道，内容却变高了 */
  const onResize = useEffectEvent(() => {
    const box = boxRef.current;
    if (!box || held) return;
    box.scrollTop = box.scrollHeight;
    lastTop.current = box.scrollTop;
  });

  useEffect(() => {
    const observer = new ResizeObserver(() => onResize());
    // 滚动容器自己的高度是固定的，变的是里面的内容
    for (const content of boxRef.current?.children ?? []) observer.observe(content);
    return () => observer.disconnect();
  }, []);
  // endregion tail-resize

  // region tail-actions
  function onScroll() {
    const box = boxRef.current;
    if (!box) return;
    const top = box.scrollTop;
    const atEnd = box.scrollHeight - box.clientHeight - top < 4;
    if (atEnd) setHeld(null);
    else if (top < lastTop.current && !held) setHeld({ start, seen: total });
    lastTop.current = top;
  }

  function showEarlier() {
    const box = boxRef.current;
    if (!box) return;
    heightBefore.current = box.scrollHeight;
    setHeld({ start: Math.max(0, start - PAGE), seen: held?.seen ?? total });
    // 补到第一行时按钮会消失，焦点先放回滚动容器
    if (start <= PAGE) box.focus();
  }

  function toEnd() {
    setHeld(null);
    boxRef.current?.focus();
  }

  return { start, newCount: held ? total - held.seen : 0, boxRef, onScroll, showEarlier, toEnd };
}
// endregion tail-actions
