// #region action-props
import type { ComponentPropsWithoutRef, ReactElement } from 'react';

export type ActionButtonProps = ComponentPropsWithoutRef<'button'> & {
  variant?: 'primary' | 'secondary';
  busy?: boolean;
};

// #endregion action-props

// #region action-button
export function ActionButton({
  variant = 'primary',
  busy = false,
  disabled = false,
  type = 'button',
  className,
  onClick,
  children,
  ...props
}: ActionButtonProps): ReactElement {
  return (
    <button
      {...props}
      className={['action-button', className].filter(Boolean).join(' ')}
      data-variant={variant}
      type={type}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-disabled={busy || props['aria-disabled']}
      onClick={(event) => {
        if (busy || props['aria-disabled'] === true || props['aria-disabled'] === 'true') {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {children}
    </button>
  );
}
// #endregion action-button
