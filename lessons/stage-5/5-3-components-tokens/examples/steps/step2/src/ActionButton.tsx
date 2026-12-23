// #region action-props
import type { ComponentProps, ReactElement } from 'react';

/** 忙碌和不可用只能选一个：两个都传时类型不通过 */
export type ButtonAvailability =
  { busy?: boolean; disabled?: undefined } | { busy?: undefined; disabled?: boolean };

export type ActionButtonProps = Omit<ComponentProps<'button'>, 'disabled'> &
  ButtonAvailability & { variant?: 'primary' | 'secondary' | 'danger' };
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
