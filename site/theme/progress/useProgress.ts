import { useMemo, useSyncExternalStore } from 'react';
import { createProgressStore, type ProgressStore } from './store.ts';

export interface UseProgressResult {
  completed: Readonly<Record<string, string>>;
  lastVisited: string | undefined;
  available: boolean;
  markComplete: (id: string) => boolean;
  unmark: (id: string) => boolean;
  visit: (id: string) => boolean;
  isDone: (id: string) => boolean;
}

let store: ProgressStore | undefined;

/** 延迟到第一次使用才创建：模块在服务端渲染时也会被导入，那时不该探测本地存储 */
export function getProgressStore(): ProgressStore {
  store ??= createProgressStore();
  return store;
}

export function useProgress(): UseProgressResult {
  const progressStore = getProgressStore();
  const snapshot = useSyncExternalStore(
    progressStore.subscribe,
    progressStore.getSnapshot,
    progressStore.getServerSnapshot,
  );

  return useMemo(
    () => ({
      completed: snapshot.completed,
      lastVisited: snapshot.lastVisited,
      available: snapshot.available,
      markComplete: progressStore.markComplete,
      unmark: progressStore.unmark,
      visit: progressStore.visit,
      isDone: (id: string) => Object.hasOwn(snapshot.completed, id),
    }),
    [snapshot, progressStore],
  );
}
