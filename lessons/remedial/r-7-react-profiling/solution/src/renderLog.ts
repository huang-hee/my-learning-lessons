import { useLayoutEffect, useState } from 'react';

/** 一次渲染记录：哪个组件、哪一个（行组件用会话 id 区分） */
export interface RenderRecord {
  component: string;
  key: string;
}

let records: RenderRecord[] = [];
const listeners = new Set<() => void>();
/** 每个组件实例最近一次记过的渲染 */
const lastToken = new Map<string, object>();

// region use-render-log
/**
 * 页面组件（行、详情）调用它上报自己的渲染。判题和示例页的面板都读这里的记录。
 *
 * 计数放在不带依赖数组的 useLayoutEffect 里，只算真正提交到页面上的渲染：
 * - 被 memo 跳过的组件不渲染，effect 也不会运行，不会记；
 * - 开发模式下 StrictMode 会把组件函数调用两次，但只提交一次，effect 只运行一次；
 * - StrictMode 挂载时还会把 effect 多运行一轮，两轮拿到的是同一次渲染的 token，第二轮不记。
 */
export function useRenderLog(component: string, key: string): void {
  // 每次渲染都是一个新对象，用来区分「新的一次渲染」和「同一次渲染的 effect 又运行了一遍」
  const token = {};
  useLayoutEffect(() => {
    if (lastToken.get(component + key) === token) return;
    lastToken.set(component + key, token);
    records.push({ component, key });
    for (const listener of listeners) listener();
  });
}
// endregion use-render-log

/** 取走目前为止的记录并清空。 */
export function takeRenders(): RenderRecord[] {
  const taken = records;
  records = [];
  return taken;
}

/** 有新记录时通知（示例页的面板用它）；返回取消订阅的函数。 */
export function subscribeRenders(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 挂载、卸载记录：判题用它认出「行被卸载又重新挂载」 */
let lifecycle: { type: 'mount' | 'unmount'; component: string; key: string }[] = [];
/** 示例页不取这份记录，只留最近的一段，免得越积越多 */
const LIFECYCLE_LIMIT = 20_000;

function logLifecycle(entry: (typeof lifecycle)[number]): void {
  if (lifecycle.length >= LIFECYCLE_LIMIT) lifecycle = lifecycle.slice(-LIFECYCLE_LIMIT / 2);
  lifecycle.push(entry);
}

/**
 * 行组件调用它上报自己的挂载和卸载。判题不包 StrictMode：开发模式下 StrictMode 挂载时会多卸载、挂载一轮，
 * 示例页不读这份记录。
 */
export function useMountLog(component: string, key: string): void {
  // 记下挂载那一刻的名字：之后 props 变了（比如下标当 key 时换了会话）也算同一个实例，不算重新挂载
  const [instance] = useState(() => ({ component, key }));
  useLayoutEffect(() => {
    logLifecycle({ type: 'mount', ...instance });
    return () => {
      logLifecycle({ type: 'unmount', ...instance });
    };
  }, [instance]);
}

/** 取走目前为止被卸载后又重新挂载的组件，并清空记录。 */
export function takeRemounts(): RenderRecord[] {
  const unmounted = new Set<string>();
  const remounted: RenderRecord[] = [];
  for (const { type, component, key } of lifecycle) {
    const id = `${component}\u0000${key}`;
    if (type === 'unmount') unmounted.add(id);
    else if (unmounted.has(id)) remounted.push({ component, key });
  }
  lifecycle = [];
  return remounted;
}
