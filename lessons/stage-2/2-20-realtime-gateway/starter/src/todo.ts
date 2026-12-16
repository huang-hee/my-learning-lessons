// 还没实现的地方用它：消息里写明属于第几步、要做什么，判题输出里能直接看到下一步该写哪里。
// 实现完对应的函数后，这些调用就不再需要了。

/** HTTP 接口和握手遇到它时返回 501，消息原样带上 */
export class TodoError extends Error {}

export function todoMessage(step: number, task: string): string {
  return `第 ${step} 步还没完成：${task}`;
}

export function todo(step: number, task: string): never {
  throw new TodoError(todoMessage(step, task));
}
