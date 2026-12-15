/** 找到最近的可滚动祖先（overflow-y 为 auto / scroll 且内容超出） */
function scrollableAncestor(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement;
  while (node && node !== document.body) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * 只滚动元素所在的滚动容器（侧边栏、目录、抽屉），让元素进入可见区域；不动页面本身，不用动画。
 * 已经完整可见时不滚；不可见时 center 为 true 滚到容器中间（首次打开时定位当前项），
 * 否则只滚到刚好露出（阅读时跟随目录高亮）。
 */
export function scrollIntoContainer(element: HTMLElement, center = false): void {
  const container = scrollableAncestor(element);
  if (!container) return;
  const box = container.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const top = rect.top - box.top + container.scrollTop;
  const bottom = top + rect.height;
  const visible =
    top >= container.scrollTop && bottom <= container.scrollTop + container.clientHeight;
  if (visible) return;
  if (center) {
    container.scrollTop = Math.max(0, top - (container.clientHeight - rect.height) / 2);
    return;
  }
  if (top < container.scrollTop) container.scrollTop = top;
  else if (bottom > container.scrollTop + container.clientHeight) {
    container.scrollTop = bottom - container.clientHeight;
  }
}
