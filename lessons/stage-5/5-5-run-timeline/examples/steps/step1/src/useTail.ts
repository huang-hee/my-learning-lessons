import { useRef, type RefObject } from 'react';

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

/** 第 4 步：现在渲染全部行，也不会滚动 */
export function useTail(total: number): Tail {
  void total;
  const boxRef = useRef<HTMLElement>(null);
  return {
    start: 0,
    newCount: 0,
    boxRef,
    onScroll: () => {},
    showEarlier: () => {},
    toEnd: () => {},
  };
}
