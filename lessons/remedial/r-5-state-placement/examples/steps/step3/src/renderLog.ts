// 渲染计数：页面组件在函数体里调用 countRender，记下自己被渲染（组件函数被调用）了几次。
// 判题和示例页都读这里的数字，不用改。

const counts = new Map<string, number>();

/** 记一次渲染，返回包括这一次在内的渲染次数。只在组件函数体里调用。 */
export function countRender(name: string): number {
  const next = (counts.get(name) ?? 0) + 1;
  counts.set(name, next);
  return next;
}

export function renderCount(name: string): number {
  return counts.get(name) ?? 0;
}

/** 所有组件当前的渲染次数，按名字列出。 */
export function renderCounts(): Record<string, number> {
  return Object.fromEntries(counts);
}

export function resetRenderCounts(): void {
  counts.clear();
}
