import type { ReactNode } from 'react';
import './ui.css';

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={['mll-tag', className].filter(Boolean).join(' ')}>{children}</span>;
}
