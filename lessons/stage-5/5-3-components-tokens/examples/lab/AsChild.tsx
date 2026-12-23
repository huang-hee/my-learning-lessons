import { cloneElement } from 'react';
import type { ReactElement } from 'react';

interface SlotProps {
  className?: string;
  'data-variant'?: string;
}

// #region as-child
/** 自己不渲染元素，把按钮的样式交给唯一的子元素 */
export function ButtonLook({ children }: { children: ReactElement<SlotProps> }): ReactElement {
  return cloneElement(children, {
    className: ['action-button', children.props.className].filter(Boolean).join(' '),
    'data-variant': 'secondary',
  });
}

/** 不接收 className 的组件：ButtonLook 给它的样式全部丢掉，也不报错 */
export function PlainLink(): ReactElement {
  return <a href="#policy">制度原文</a>;
}
// #endregion as-child
