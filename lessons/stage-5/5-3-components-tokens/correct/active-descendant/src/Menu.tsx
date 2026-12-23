import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

// 焦点一直在菜单容器上，用 aria-activedescendant 指出当前是哪一项
export function Menu({ label, items }: { label: string; items: MenuItem[] }): ReactElement {
  const baseId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;

  useEffect(() => {
    if (open) list.current?.focus();
  }, [open]);

  const choose = (item: MenuItem | undefined) => {
    if (!item || item.disabled) return;
    trigger.current?.focus();
    setActive(null);
    item.onSelect();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const at = active ?? 0;
    switch (event.key) {
      case 'ArrowDown':
        setActive((at + 1) % items.length);
        break;
      case 'ArrowUp':
        setActive((at + items.length - 1) % items.length);
        break;
      case 'Home':
        setActive(0);
        break;
      case 'End':
        setActive(items.length - 1);
        break;
      case 'Enter':
      case ' ':
        choose(items[at]);
        break;
      case 'Escape':
        trigger.current?.focus();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const closeWhenFocusLeaves = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setActive(null);
  };

  return (
    <div className="menu-anchor">
      <ActionButton
        ref={trigger}
        variant="secondary"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setActive(open ? null : 0)}
      >
        {label}
      </ActionButton>
      {open && (
        <ul
          className="menu"
          role="menu"
          aria-label={label}
          tabIndex={-1}
          ref={list}
          aria-activedescendant={`${baseId}${active}`}
          onKeyDown={handleKeyDown}
          onBlur={closeWhenFocusLeaves}
        >
          {items.map((item, index) => (
            <li
              key={item.label}
              id={`${baseId}${index}`}
              role="menuitem"
              aria-disabled={item.disabled ? true : undefined}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
            >
              {item.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
