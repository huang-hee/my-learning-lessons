import { useState } from 'react';
import type { ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <div className="menu-anchor">
      <ActionButton variant="secondary" onClick={() => setOpen(!open)}>
        {label}
      </ActionButton>
      {open && (
        <div className="menu">
          {items.map((item) => (
            <button key={item.label} type="button" disabled={item.disabled} onClick={item.onSelect}>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
