import { useSyncExternalStore } from 'react';

/** 没存进浏览器的草稿放在这里，这次打开期间照样能用 */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function raw(key: string): string | null {
  const unsaved = memory.get(key);
  if (unsaved !== undefined) return unsaved;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parse<T>(text: string | null, isValid: (value: unknown) => value is T): T | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isValid(value) ? value : null;
  } catch {
    return null;
  }
}

export function readDraft<T>(key: string, isValid: (value: unknown) => value is T): T | null {
  return parse(raw(key), isValid);
}

export function writeDraft(key: string, value: unknown) {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    memory.delete(key);
  } catch {
    memory.set(key, text);
  }
  for (const listener of listeners) listener();
}

export function clearDraft(key: string) {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // 本来就没有存下
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDraft<T>(key: string, initial: T, isValid: (value: unknown) => value is T) {
  const text = useSyncExternalStore(subscribe, () => raw(key));
  return [parse(text, isValid) ?? initial, (value: T) => writeDraft(key, value)] as const;
}
