import { useState } from 'react';

export function readDraft<T>(key: string, isValid: (value: unknown) => value is T): T | null {
  void key;
  void isValid;
  // 读出草稿，不合格的当作没有。
  return null;
}

export function writeDraft(key: string, value: unknown) {
  void key;
  void value;
}

export function clearDraft(key: string) {
  void key;
}

/** 像 useState，但每次修改都存下来。换了 key 就换一份草稿 */
export function useDraft<T>(key: string, initial: T, isValid: (value: unknown) => value is T) {
  void key;
  void isValid;
  // 现在只放在组件里，表单一消失就没了。
  return useState(initial);
}
