import { useEffect, useId, useRef } from 'react';
import type { KeyboardEvent, ReactElement, ReactNode, RefObject } from 'react';

export interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  fallbackFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

const focusable = 'button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]';

export function Dialog(props: DialogProps): ReactElement | null {
  return props.open ? <OpenDialog {...props} /> : null;
}

/** 对话框以外的部分都不能操作，关闭时恢复 */
function blockOthers(box: HTMLElement): () => void {
  const blocked: Element[] = [];
  let node: Element = box;
  while (node !== document.body && node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling.hasAttribute('inert')) continue;
      sibling.setAttribute('inert', '');
      blocked.push(sibling);
    }
    node = node.parentElement;
  }
  return () => blocked.forEach((element) => element.removeAttribute('inert'));
}

/** 把焦点还给打开它的按钮；按钮不能用了就放到备用的位置 */
function giveBack(opener: HTMLElement | null, fallback: DialogProps['fallbackFocus']) {
  opener?.focus();
  const landed = opener !== document.body && document.activeElement === opener;
  if (!landed || opener?.matches(':disabled')) fallback?.current?.focus();
}

// 不用原生 dialog：只在打开时渲染，自己圈住焦点，卸载时归还
function OpenDialog(props: DialogProps): ReactElement {
  const { title, onClose, initialFocus, fallbackFocus, children } = props;
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const release = blockOthers(box.current!);
    (initialFocus?.current ?? heading.current)?.focus();
    return () => {
      release();
      // 等这次提交里的其他改动都写进页面，再看原来的按钮还能不能用
      queueMicrotask(() => giveBack(opener, fallbackFocus));
    };
  }, [initialFocus, fallbackFocus]);

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const items = [...box.current!.querySelectorAll<HTMLElement>(focusable)];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
    items[next]?.focus();
  }

  return (
    <div
      className="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      ref={box}
      onKeyDown={handleKeyDown}
    >
      <h2 id={titleId} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      {children}
    </div>
  );
}
