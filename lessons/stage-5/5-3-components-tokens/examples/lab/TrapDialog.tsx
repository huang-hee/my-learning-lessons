// #region trap-dialog
import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';

const focusable = 'button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]';

interface TrapDialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** 不用原生 dialog 时要自己做的事。外层在打开时才渲染它 */
export function TrapDialog({ title, onClose, children }: TrapDialogProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const opener = document.activeElement;
    box.current?.querySelector<HTMLElement>(focusable)?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  function keepFocusInside(event: KeyboardEvent) {
    if (event.key === 'Escape') onClose();
    if (event.key !== 'Tab') return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(focusable)];
    const edge = event.shiftKey ? items.at(0) : items.at(-1);
    if (document.activeElement !== edge) return;
    event.preventDefault();
    (event.shiftKey ? items.at(-1) : items.at(0))?.focus();
  }

  return (
    <div
      className="dialog trap-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={box}
      onKeyDown={keepFocusInside}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>
  );
}
// #endregion trap-dialog
