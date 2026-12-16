// 渲染和挂载计数：场景组件在函数体里调用 countRender，在挂载时的 effect 里调用 countMount。
// 示例页、判题和 examples/ 里的脚本都读这里的数字。

const renders = new Map<string, number>();
const mounts = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
let notifyQueued = false;

/** 在组件函数体里调用：函数每被调用一次记一次，包括 StrictMode 多调用的那一次 */
export function countRender(name: string): void {
  renders.set(name, (renders.get(name) ?? 0) + 1);
  changed();
}

/** 在 useEffect(…, []) 里调用：组件每挂载一次记一次 */
export function countMount(name: string): void {
  mounts.set(name, (mounts.get(name) ?? 0) + 1);
  changed();
}

export function renderCount(name: string): number {
  return renders.get(name) ?? 0;
}

export function mountCount(name: string): number {
  return mounts.get(name) ?? 0;
}

export function resetCounts(): void {
  renders.clear();
  mounts.clear();
  changed();
}

/** 给示例页的计数面板订阅用（useSyncExternalStore） */
export function subscribeCounts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function countsVersion(): number {
  return version;
}

function changed(): void {
  version += 1;
  // 计数发生在别的组件渲染期间，不能当场通知面板更新（React 不允许渲染中更新另一个组件），
  // 留到当前这轮任务结束后再通知
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const listener of listeners) listener();
  });
}
