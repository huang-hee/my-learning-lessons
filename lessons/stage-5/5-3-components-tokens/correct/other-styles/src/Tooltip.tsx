import { cloneElement, useEffect, useId, useState } from 'react';
import type { ReactElement } from 'react';

interface TooltipProps {
  text: string;
  children: ReactElement<{ 'aria-describedby'?: string }>;
}

// 气泡只在显示时渲染，显示期间监听整个页面的 Esc
export function Tooltip({ text, children }: TooltipProps): ReactElement {
  const id = useId();
  const [reasons, setReasons] = useState<readonly string[]>([]);
  const open = reasons.length > 0;
  const add = (reason: string) => setReasons((old) => [...new Set([...old, reason])]);
  const drop = (reason: string) => setReasons((old) => old.filter((item) => item !== reason));

  useEffect(() => {
    if (!open) return;
    const hide = (event: KeyboardEvent) => event.key === 'Escape' && setReasons([]);
    document.addEventListener('keydown', hide);
    return () => document.removeEventListener('keydown', hide);
  }, [open]);

  return (
    <span
      className="tooltip-anchor"
      onMouseOver={() => add('hover')}
      onMouseLeave={() => drop('hover')}
      onFocusCapture={() => add('focus')}
      onBlurCapture={() => drop('focus')}
    >
      {open ? cloneElement(children, { 'aria-describedby': id }) : children}
      {open && (
        <span className="tooltip" role="tooltip" id={id}>
          {text}
        </span>
      )}
    </span>
  );
}
