// 渲染计数：ConversationList 每渲染一次记一次，示例页和判题读这里的数字
let count = 0;

export function countRender(): void {
  count += 1;
}

export function renderCount(): number {
  return count;
}

export function resetRenderCount(): void {
  count = 0;
}
