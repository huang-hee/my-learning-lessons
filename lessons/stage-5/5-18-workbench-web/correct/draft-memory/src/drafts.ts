import { useSyncExternalStore } from 'react';

/** 草稿的主本放在模块变量里，读写都以它为准。浏览器存储只是备份，刷新页面后从那里读回来 */
const drafts = new Map<string, unknown>();
const listeners = new Set<() => void>();

function current(key: string): unknown {
  if (!drafts.has(key)) drafts.set(key, restore(key));
  return drafts.get(key);
}

function restore(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export function readDraft<T>(key: string, isValid: (value: unknown) => value is T): T | null {
  const value = current(key);
  return isValid(value) ? value : null;
}

export function writeDraft(key: string, value: unknown) {
  drafts.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 备份没存下，主本还在
  }
  for (const listener of listeners) listener();
}

export function clearDraft(key: string) {
  drafts.set(key, null);
  try {
    localStorage.removeItem(key);
  } catch {
    // 本来就没有备份
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDraft<T>(key: string, initial: T, isValid: (value: unknown) => value is T) {
  const value = useSyncExternalStore(subscribe, () => readDraft(key, isValid));
  return [value ?? initial, (next: T) => writeDraft(key, next)] as const;
}
