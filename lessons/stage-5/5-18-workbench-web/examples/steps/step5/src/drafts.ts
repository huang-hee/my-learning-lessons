import { useState } from 'react';

// #region storage
export function readDraft<T>(key: string, isValid: (value: unknown) => value is T): T | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return isValid(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 存不下只影响刷新后恢复，不影响现在填的内容
  }
}

export function clearDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // 浏览器禁用了存储，本来就没有存下
  }
}
// #endregion storage

// #region hook
/** 像 useState，但每次修改都存下来。换了 key 就换一份草稿 */
export function useDraft<T>(key: string, initial: T, isValid: (value: unknown) => value is T) {
  const [draft, setDraft] = useState(() => ({ key, value: readDraft(key, isValid) ?? initial }));
  const current = draft.key === key ? draft.value : (readDraft(key, isValid) ?? initial);
  function change(value: T) {
    writeDraft(key, value);
    setDraft({ key, value });
  }
  return [current, change] as const;
}
// #endregion hook
