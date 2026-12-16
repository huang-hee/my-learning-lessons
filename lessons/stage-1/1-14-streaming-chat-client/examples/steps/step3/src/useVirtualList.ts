// 来自 1.12 的参考答案。第 3 步在这里加上「一直挂载的项」：搜「第 3 步」。
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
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
  /** 第 3 步：不在可见范围里也一直渲染的项，如等待确认的工具卡片、焦点所在的项 */
  keepMounted?: readonly number[];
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

// region threshold
/** 离底部不到这么多像素，就算停在底部 */
const BOTTOM_THRESHOLD = 8;
// endregion threshold

// region signature
const defaultMeasure = (element: HTMLElement) => element.getBoundingClientRect().height;

export function useVirtualList({
  count,
  estimateHeight,
  overscan = 4,
  measureItem = defaultMeasure,
  keepMounted = [],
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

  // region anchor-state
  /** 测量时攒下的滚动补偿，等新的总高度写进 DOM 后再加到 scrollTop 上 */
  const pendingShiftRef = useRef(0);
  // endregion anchor-state

  // region follow-state
  // 是否贴底。一打开会话就停在最新的消息，所以初始为 true。
  // state 用来渲染，ref 给测量回调读：回调里读 state 会读到旧值
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  /** 离开底部那一刻有几条消息 */
  const [countWhenLeft, setCountWhenLeft] = useState(count);
  /** 上一次滚动事件时的位置，用来判断是不是往上滚 */
  const lastPositionRef = useRef(0);
  // endregion follow-state

  // region total
  // 新消息追加在末尾：项数变了，先让高度表跟上
  if (heights.count !== count) heights.setCount(count);
  const totalHeight = heights.total();
  // endregion total

  // region top
  // 贴底时，滚动位置由总高度推出来，不用等滚动事件
  const top = following ? Math.max(0, totalHeight - viewport) : scrollTop;
  // endregion top

  // region range
  const items: VirtualItem[] = [];
  if (count > 0) {
    const first = Math.max(0, heights.indexAt(top) - overscan);
    const last = Math.min(count - 1, heights.indexAt(top + viewport) + overscan);
    // 第 3 步：可见范围之外、要一直挂载的项也渲染出来。卸载会丢掉组件里的 state 和焦点
    const indexes = new Set<number>();
    for (let index = first; index <= last; index += 1) indexes.add(index);
    for (const index of keepMounted) if (index >= 0 && index < count) indexes.add(index);
    for (const index of [...indexes].sort((a, b) => a - b)) {
      items.push({ index, top: heights.offsetOf(index) });
    }
  }
  // endregion range

  // region measure
  const measure = useCallback(
    (element: HTMLElement) => {
      const index = Number(element.dataset['index']);
      if (!Number.isInteger(index) || index >= heights.count) return;
      const container = containerRef.current;
      // 这一项的顶部在视口上沿之上，它变高会把视口里的内容往下推。
      // 上沿的位置要算上这一轮已经攒下、还没写进 DOM 的补偿
      const viewportTop = (container?.scrollTop ?? 0) + pendingShiftRef.current;
      const above = heights.offsetOf(index) < viewportTop;
      const delta = heights.set(index, measureItem(element));
      if (delta === 0) return;
      if (above && !followingRef.current) pendingShiftRef.current += delta;
      setVersion((version) => version + 1);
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

  // region sync-scroll
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    if (following) {
      // 贴底：总高度变了（新消息、正在生成的消息变高）就滚到底。
      // 视口高度读容器当前的值：容器刚变了大小时，state 里的 viewport 可能还是旧的
      container.scrollTop = Math.max(0, totalHeight - container.clientHeight);
    } else if (pendingShiftRef.current !== 0) {
      // 滚动锚定：上方的项变高了多少，滚动位置就往下移多少，画面里的内容不动
      container.scrollTop += pendingShiftRef.current;
    }
    pendingShiftRef.current = 0;
  });
  // endregion sync-scroll

  // region scroll
  function onScroll() {
    const container = containerRef.current;
    if (container === null) return;
    // 位置、视口高度、是否贴底都读当前的值，不用这次渲染时的 state：
    // 容器变高时，浏览器先收回 scrollTop、派发 scroll，React 还没用新的视口高度重新渲染
    const position = container.scrollTop;
    const following = followingRef.current;
    // 内容变高时，离底部的距离也会变大，这不是用户离开了底部：只有往上滚才算离开
    const scrolledUp = position < lastPositionRef.current;
    lastPositionRef.current = position;
    const atBottom = position + container.clientHeight >= heights.total() - BOTTOM_THRESHOLD;
    const next = atBottom || (following && !scrolledUp);
    // 从底部离开的那一刻记下条数，之后多出来的就是「新消息」
    if (following && !next) setCountWhenLeft(count);
    followingRef.current = next;
    setFollowing(next);
    setScrollTop(position);
  }

  function scrollToBottom() {
    followingRef.current = true;
    setFollowing(true);
  }
  // endregion scroll

  // region return
  return {
    scrollRef,
    onScroll,
    measureRef,
    items,
    totalHeight,
    atBottom: following,
    newCount: following ? 0 : count - countWhenLeft,
    scrollToBottom,
  };
}
// endregion return
