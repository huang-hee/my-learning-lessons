// #region tooltip-state
import { cloneElement, useEffect, useId, useState } from 'react';
import type { ReactElement } from 'react';

interface TooltipProps {
  text: string;
  /** 一个能聚焦、并且会把 aria-describedby 传给真实元素的控件 */
  children: ReactElement<{ 'aria-describedby'?: string }>;
}

export function Tooltip({ text, children }: TooltipProps): ReactElement {
  const id = useId();
  // 悬停和聚焦分开记：两个都离开了才收起
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || focused;
  const describedBy = [children.props['aria-describedby'], id].filter(Boolean).join(' ');

  useEffect(() => {
    if (!open) return;
    // 只用鼠标悬停时，焦点在别处，按键不经过这个组件，所以在 document 上听
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setHovered(false);
      setFocused(false);
    }
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [open]);
  // #endregion tooltip-state

  // #region tooltip-view
  return (
    <span
      className="tooltip-anchor"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {cloneElement(children, { 'aria-describedby': describedBy })}
      <span className="tooltip" role="tooltip" id={id} hidden={!open}>
        {text}
      </span>
    </span>
  );
}
// #endregion tooltip-view
