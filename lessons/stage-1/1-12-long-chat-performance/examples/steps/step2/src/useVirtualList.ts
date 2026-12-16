import { useCallback, useRef, useState } from 'react';
import { createHeights } from './heights.ts';

// region types
export interface VirtualListOptions {
  /** 一共多少项 */
  count: number;
  /** 没测量过的项按这个高度估算 */
  estimateHeight: number;
  /** 可见范围上下各多渲染几项，快速滚动时不露白 */
  overscan?: number;
  /** 读一项的实际高度。默认用 getBoundingClientRect；jsdom 没有布局，测试里传入假的测量函数 */
  measureItem?: (element: HTMLElement) => number;
}

export interface VirtualItem {
  index: number;
  /** 这一项顶部到列表顶部的距离 */
  top: number;
}

export interface VirtualList {
  /** 挂到滚动容器上 */
  scrollRef: (element: HTMLElement | null) => void;
  /** 交给滚动容器的 onScroll */
  onScroll: () => void;
  /** 挂到每一项的外层元素上，元素要带 data-index 属性 */
  measureRef: (element: HTMLElement | null) => void;
  /** 需要渲染的项 */
  items: VirtualItem[];
  /** 整个列表的高度，撑开滚动条 */
  totalHeight: number;
  /** 是否停在底部：停在底部时，新内容到来会自动滚到底 */
  atBottom: boolean;
  /** 离开底部之后新来了几条 */
  newCount: number;
  scrollToBottom: () => void;
}
// endregion types

// region signature
const defaultMeasure = (element: HTMLElement) => element.getBoundingClientRect().height;

export function useVirtualList({
  count,
  estimateHeight,
  overscan = 4,
  measureItem = defaultMeasure,
}: VirtualListOptions): VirtualList {
  // endregion signature
  // region state
  // 高度表是可变对象，改了它不会触发渲染；version 加一来通知 React 重新渲染
  const [heights] = useState(() => createHeights(count, estimateHeight));
  const [, setVersion] = useState(0);
  const [viewport, setViewport] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const containerRef = useRef<HTMLElement | null>(null);
  // endregion state

  // region total
  // 新消息追加在末尾：项数变了，先让高度表跟上
  if (heights.count !== count) heights.setCount(count);
  const totalHeight = heights.total();
  // endregion total

  // region top
  const top = scrollTop;
  // endregion top

  // region range
  const items: VirtualItem[] = [];
  if (count > 0) {
    const first = Math.max(0, heights.indexAt(top) - overscan);
    const last = Math.min(count - 1, heights.indexAt(top + viewport) + overscan);
    for (let index = first; index <= last; index += 1) {
      items.push({ index, top: heights.offsetOf(index) });
    }
  }
  // endregion range

  // region measure
  const measure = useCallback(
    (element: HTMLElement) => {
      const index = Number(element.dataset['index']);
      if (!Number.isInteger(index) || index >= heights.count) return;
      // 高度变了才重新渲染，位置要跟着重算
      if (heights.set(index, measureItem(element)) !== 0) setVersion((version) => version + 1);
    },
    [heights, measureItem],
  );
  // endregion measure

  // region observe
  const measureRef = useCallback(
    (element: HTMLElement | null) => {
      if (element === null) return;
      // 挂载时量一次；之后内容变化（逐字生成、图片加载）靠 ResizeObserver 通知
      measure(element);
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => measure(element));
      observer.observe(element);
      return () => observer.disconnect();
    },
    [measure],
  );
  // endregion observe

  // region container
  const scrollRef = useCallback((element: HTMLElement | null) => {
    containerRef.current = element;
    if (element === null) return;
    setViewport(element.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(() => setViewport(element.clientHeight));
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  // endregion container

  // region scroll
  function onScroll() {
    const container = containerRef.current;
    if (container !== null) setScrollTop(container.scrollTop);
  }
  // endregion scroll

  // region return
  return {
    scrollRef,
    onScroll,
    measureRef,
    items,
    totalHeight,
    // 贴底和新消息提示在第 4 步实现
    atBottom: false,
    newCount: 0,
    scrollToBottom: () => {},
  };
}
// endregion return
