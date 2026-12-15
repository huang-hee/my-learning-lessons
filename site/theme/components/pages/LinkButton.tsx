import { Link } from '@rspress/core/theme';
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../icons/Icon.tsx';
import '../ui/ui.css';

export interface LinkButtonProps {
  href: string;
  variant?: 'primary' | 'secondary';
  icon?: IconName;
  className?: string;
  onClick?: () => void;
  children: ReactNode;
}

/** 外观同 Button、语义是链接：跳转用链接，键盘与右键「新标签打开」都正常 */
export function LinkButton({
  href,
  variant = 'primary',
  icon,
  className,
  onClick,
  children,
}: LinkButtonProps) {
  return (
    <Link
      href={href}
      className={['mll-button', `mll-button--${variant}`, 'mll-link-button', className]
        .filter(Boolean)
        .join(' ')}
      onClick={onClick}
    >
      {icon && <Icon name={icon} />}
      {children}
    </Link>
  );
}
