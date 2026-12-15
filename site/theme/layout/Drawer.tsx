import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from '../components/ui/IconButton.tsx';
import { useFocusTrap } from './useFocusTrap.ts';
import './drawer.css';

export interface DrawerProps {
  open: boolean;
  title: string;
  side?: 'left' | 'bottom';
  onClose: () => void;
  children: ReactNode;
}

/** 手机端抽屉：点遮罩、「关闭」或 Esc 收起；打开时焦点落在「关闭」按钮上 */
export function Drawer({ open, title, side = 'left', onClose, children }: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(open, panelRef, onClose, closeRef);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className={`mll-drawer mll-drawer--${side}`} ref={panelRef}>
      <div className="mll-drawer__scrim" onClick={onClose} aria-hidden="true" />
      <div className="mll-drawer__panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="mll-drawer__header">
          <h2 className="mll-drawer__title">{title}</h2>
          <IconButton icon="x" label="关闭" onClick={onClose} ref={closeRef} />
        </div>
        <div className="mll-drawer__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
