/**
 * 页面提交时发出的通知。判题和示例页用它观察「某一次提交里，输入框和列表各显示的是什么」，
 * 学习者不用改这个文件。通知在提交阶段（useLayoutEffect）发出，此时 DOM 已经是这次提交的样子。
 */
export type ProbeEvent =
  /** 输入框提交了新的值；keyTime 是触发它的按键时间（performance.now() 的时间轴），不是按键触发的为 null */
  | { type: 'input'; value: string; keyTime: number | null }
  /** 建议列表提交了某个关键词的结果 */
  | { type: 'list'; query: string };

type Listener = (event: ProbeEvent) => void;

const listeners = new Set<Listener>();

export function subscribeProbe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitProbe(event: ProbeEvent): void {
  for (const listener of listeners) listener(event);
}
