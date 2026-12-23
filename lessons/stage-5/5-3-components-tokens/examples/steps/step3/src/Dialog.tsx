// #region dialog-props
import { useEffect, useId, useRef } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';

export interface DialogProps {
  open: boolean;
  title: string;
  /** 用户按 Esc，或浏览器自己关掉了对话框 */
  onClose: () => void;
  /** 打开时先聚焦谁。不传就由浏览器选第一个能聚焦的 */
  initialFocus?: RefObject<HTMLElement | null>;
  /** 打开它的按钮不见了或者不能聚焦时，关闭后把焦点放到这里 */
  fallbackFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

function returnFocus(opener: Element | null, fallback: DialogProps['fallbackFocus']) {
  // Safari 里点按钮不会聚焦它，这时 opener 是 body
  const usable = opener?.isConnected && opener !== document.body && !opener.matches(':disabled');
  if (usable && opener instanceof HTMLElement) {
    opener.focus();
  } else {
    fallback?.current?.focus();
  }
}
// #endregion dialog-props

// #region dialog
export function Dialog({
  open,
  title,
  onClose,
  initialFocus,
  fallbackFocus,
  children,
}: DialogProps): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const opener = document.activeElement;
    element.showModal();
    initialFocus?.current?.focus();
    return () => {
      // 按 Esc 时浏览器已经关掉了它，这时再调用 close() 什么也不做
      element.close();
      returnFocus(opener, fallbackFocus);
    };
  }, [open, initialFocus, fallbackFocus]);

  return (
    <dialog
      className="dialog"
      ref={dialog}
      aria-labelledby={titleId}
      onClose={(event) => {
        // 浏览器自己关掉的才要通知外面，由 open 变成 false 引起的不用
        if (open && !event.currentTarget.open) onClose();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {open && children}
    </dialog>
  );
}
// #endregion dialog
