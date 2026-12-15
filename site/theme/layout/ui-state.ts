import { useSyncExternalStore } from 'react';

// 顶栏和课文布局是框架 Layout 里的兄弟组件，抽屉开关放在模块级的小 store 里共享
type Listener = () => void;
let lessonDrawerOpen = false;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

export function setLessonDrawerOpen(open: boolean) {
  if (lessonDrawerOpen === open) return;
  lessonDrawerOpen = open;
  emit();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLessonDrawerOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => lessonDrawerOpen,
    () => false,
  );
}
