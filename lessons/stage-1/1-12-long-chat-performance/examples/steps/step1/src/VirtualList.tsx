import type { Key, ReactNode } from 'react';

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

// region starter
// 起始版本：每一条消息都渲染出来，一万条就是一万组 DOM 节点。
// 按课文「动手写」第 2 步改成只渲染可见范围
export function VirtualList({
  count,
  renderItem,
  getKey = (index) => index,
  className,
  label,
}: VirtualListProps) {
  return (
    <div className="virtual-list">
      <div
        className={className}
        role="list"
        aria-label={label}
        tabIndex={0}
        style={{ overflowY: 'auto' }}
      >
        {Array.from({ length: count }, (_, index) => (
          <div key={getKey(index)} data-index={index} role="listitem">
            {renderItem(index)}
          </div>
        ))}
      </div>
    </div>
  );
}
// endregion starter
