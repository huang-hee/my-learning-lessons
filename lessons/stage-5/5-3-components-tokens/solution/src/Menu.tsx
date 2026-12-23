// #region menu-open
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }): ReactElement {
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    // 点了菜单以外的地方就收起，焦点留给用户点的那个控件
    function closeOutside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  /** 先把焦点还给按钮，再让菜单项从页面上消失 */
  function close() {
    trigger.current?.focus();
    setOpen(false);
  }
  // #endregion menu-open

  // #region menu-keys
  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const current = options.findIndex((option) => option === document.activeElement);
    const targets: Record<string, number> = {
      ArrowDown: (current + 1) % options.length,
      ArrowUp: (current - 1 + options.length) % options.length,
      Home: 0,
      End: options.length - 1,
    };
    // Tab 不拦截：焦点先回到按钮，浏览器再从按钮移到下一个控件
    if (event.key === 'Escape' || event.key === 'Tab') close();
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    options[next]?.focus();
  }
  // #endregion menu-keys

  // #region menu-view
  return (
    <div className="menu-anchor" ref={root}>
      <ActionButton
        ref={trigger}
        variant="secondary"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        {label}
      </ActionButton>
      {open && (
        <div className="menu" role="menu" id={menuId} aria-label={label} onKeyDown={handleKeyDown}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled || undefined}
              onClick={() => {
                if (item.disabled) return;
                close();
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
// #endregion menu-view
