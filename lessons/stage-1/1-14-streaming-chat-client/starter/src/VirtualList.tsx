// 来自 1.12 的参考答案。第 3 步要在这里加上「一直挂载的项」和「回到底部」按钮的提示文字。
import type { Key, ReactNode } from 'react';
import { useVirtualList } from './useVirtualList.ts';

// region props
export interface VirtualListProps {
  /** 一共多少项 */
  count: number;
  /** 第 index 项的内容，由调用方决定渲染什么 */
  renderItem: (index: number) => ReactNode;
  /** 第 index 项的 key，默认用下标；消息有 id 时传 id */
  getKey?: (index: number) => Key;
  /** 没测量过的项按这个高度估算 */
  estimateHeight: number;
  /** 可见范围上下各多渲染几项 */
  overscan?: number;
  /** 读一项的实际高度，默认用 getBoundingClientRect；测试里传入假的测量函数 */
  measureItem?: (element: HTMLElement) => number;
  /** 滚动容器的类名，容器要有确定的高度 */
  className?: string;
  /** 给读屏软件的列表名称，如「对话记录」 */
  label: string;
}
// endregion props

// region component
export function VirtualList({
  count,
  renderItem,
  getKey = (index) => index,
  estimateHeight,
  overscan,
  measureItem,
  className,
  label,
}: VirtualListProps) {
  const { scrollRef, onScroll, measureRef, items, totalHeight, newCount, scrollToBottom } =
    useVirtualList({ count, estimateHeight, overscan, measureItem });
  // endregion component

  // region render
  return (
    <div className="virtual-list">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={className}
        role="list"
        aria-label={label}
        tabIndex={0}
        // 滚动位置由这里自己补偿，关掉浏览器的滚动锚定，免得两边一起调整
        style={{ overflowY: 'auto', overflowAnchor: 'none' }}
      >
        {/* 撑开滚动条：高度是所有项的总高度，每一项按算好的位置绝对定位 */}
        <div style={{ position: 'relative', height: totalHeight }}>
          {items.map(({ index, top }) => (
            <div
              key={getKey(index)}
              ref={measureRef}
              data-index={index}
              role="listitem"
              aria-setsize={count}
              aria-posinset={index + 1}
              style={{ position: 'absolute', top, left: 0, right: 0 }}
            >
              {renderItem(index)}
            </div>
          ))}
        </div>
      </div>
      {newCount > 0 && (
        <button type="button" className="virtual-list__new" onClick={scrollToBottom}>
          {newCount} 条新消息 ↓
        </button>
      )}
    </div>
  );
}
// endregion render
