import type { ReactNode } from 'react';
import { Icon } from '../../../icons/Icon.tsx';
import '../authoring.css';

export interface CalloutProps {
  /** warning 用于「常见错误」，info 用于补充说明 */
  type?: 'warning' | 'info';
  title?: string;
  children?: ReactNode;
}

const TYPE_TEXT = { warning: '注意', info: '说明' } as const;

/**
 * 提示框。课文里直接写：
 * <Callout type="warning" title="停止后仍在追加文字">正文，可以用 Markdown</Callout>
 */
export default function Callout({ type = 'info', title, children }: CalloutProps) {
  return (
    <aside className={`mll-callout mll-callout--${type}`} aria-label={title ?? TYPE_TEXT[type]}>
      <Icon name={type === 'warning' ? 'alert-triangle' : 'info'} className="mll-callout__icon" />
      <div className="mll-callout__body">
        {title && (
          <p className="mll-callout__title">
            {/* 类型不只靠颜色和图标区分：读屏先读出类型 */}
            <span className="mll-visually-hidden">{TYPE_TEXT[type]}：</span>
            {title}
          </p>
        )}
        <div className="mll-callout__content">{children}</div>
      </div>
    </aside>
  );
}
