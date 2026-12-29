// #region action-for
import { useEffect } from 'react';
import { flowStore } from './flowStore.ts';

const actions = flowStore.getState();

/** 焦点在能打字的地方，按键归浏览器管 */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('input, textarea, select, [contenteditable]') !== null
  );
}

function actionFor(event: KeyboardEvent): (() => void) | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return undefined;
  const key = event.key.toLowerCase();
  if (key === 's') return () => void actions.save();
  if (isTyping(event.target)) return undefined;
  if (key === 'z') return event.shiftKey ? actions.redo : actions.undo;
  if (key === 'y') return actions.redo;
  if (key === 'a') return actions.selectAll;
  return undefined;
}
// #endregion action-for

// #region use-shortcuts
export function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = actionFor(event);
      if (!action) return;
      event.preventDefault();
      action();
    };
    // 用户选中了页面上的文字，或者焦点在输入框里，要复制的是文字
    const onCopy = (event: ClipboardEvent) => {
      if (isTyping(event.target) || !(getSelection()?.isCollapsed ?? true)) return;
      const text = actions.copy();
      if (text === undefined) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', text);
      if (event.type === 'cut') actions.removeSelected();
    };
    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain');
      if (isTyping(event.target) || !text) return;
      event.preventDefault();
      actions.paste(text);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
}
// #endregion use-shortcuts
