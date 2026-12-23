import {
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

type ConfirmDialogProps = {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
  children: ReactNode;
};

/** 不用 dialog 元素：背景设成 inert，焦点圈在两个按钮之间，移走时先放开背景再还焦点 */
export function ConfirmDialog(props: ConfirmDialogProps): ReactElement {
  const { title, confirmLabel, onConfirm, onBack, children } = props;
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const opener = document.activeElement;
    const outside = [...document.body.children].filter(
      (element) => element !== box.current && !element.hasAttribute('inert'),
    );
    outside.forEach((element) => element.setAttribute('inert', ''));
    box.current?.querySelector('button')?.focus();
    return () => {
      outside.forEach((element) => element.removeAttribute('inert'));
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') onBack();
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    buttons[document.activeElement === buttons[0] ? 1 : 0]?.focus();
  }

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onKeyDown={onKeyDown}
    >
      <h3 id={`${id}-title`}>{title}</h3>
      <div id={`${id}-text`}>{children}</div>
      <button type="button" onClick={onBack}>
        返回
      </button>
      <button type="button" className="danger" onClick={onConfirm}>
        {confirmLabel}
      </button>
    </div>,
    document.body,
  );
}
