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

export function Dialog({ open, title, children }: DialogProps): ReactElement | null {
  if (!open) return null;
  return (
    <div className="dialog">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
