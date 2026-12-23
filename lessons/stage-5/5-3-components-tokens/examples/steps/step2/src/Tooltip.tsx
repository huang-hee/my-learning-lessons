import type { ReactElement } from 'react';

interface TooltipProps {
  text: string;
  /** 一个能聚焦、并且会把 aria-describedby 传给真实元素的控件 */
  children: ReactElement<{ 'aria-describedby'?: string }>;
}

export function Tooltip({ text, children }: TooltipProps): ReactElement {
  return <span title={text}>{children}</span>;
}
