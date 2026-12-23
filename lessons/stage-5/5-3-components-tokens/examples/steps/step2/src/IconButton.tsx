// #region icon-button
import type { ComponentProps, ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';
import type { ButtonAvailability } from './ActionButton.tsx';

type IconButtonProps = Omit<ComponentProps<'button'>, 'disabled' | 'children' | 'aria-label'> &
  ButtonAvailability & { label: string; icon: ReactElement };

export function IconButton({ label, icon, className, ...props }: IconButtonProps): ReactElement {
  return (
    <ActionButton
      {...props}
      variant="secondary"
      className={['icon-button', className].filter(Boolean).join(' ')}
      aria-label={label}
    >
      <span aria-hidden="true">{icon}</span>
    </ActionButton>
  );
}
// #endregion icon-button
