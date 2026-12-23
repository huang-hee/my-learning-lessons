// region imports
import { useId, useLayoutEffect, useRef, type ReactElement, type ReactNode } from 'react';
// endregion imports

// region props
type ConfirmDialogProps = {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
  children: ReactNode;
};
// endregion props

// region dialog
/** 不能撤销的操作再确认一次。打开时焦点在「返回」上 */
export function ConfirmDialog(props: ConfirmDialogProps): ReactElement {
  const { title, confirmLabel, onConfirm, onBack, children } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    back.current?.focus();
    // 要赶在元素移出页面之前关：浏览器这时才会把焦点还给打开它的按钮
    return () => element?.close();
  }, []);

  // endregion dialog

  // region dialog-view
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onClose={(event) => {
        // 按 Esc 关掉时通知外面。StrictMode 关一次又打开时，这里看到的是开着的
        if (!event.currentTarget.open) onBack();
      }}
    >
      <h3 id={`${id}-title`}>{title}</h3>
      <div id={`${id}-text`}>{children}</div>
      <div className="actions">
        <button ref={back} type="button" onClick={onBack}>
          返回
        </button>
        <button type="button" className="danger" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
// endregion dialog-view
