// #region icon-button
import type { ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';
import type { ActionButtonProps } from './ActionButton.tsx';

type IconButtonProps = Omit<ActionButtonProps, 'children' | 'variant' | 'aria-label'> & {
  label: string;
  icon: ReactElement;
};

export function IconButton({ label, icon, className, ...props }: IconButtonProps): ReactElement {
  void label;

  return (
    <ActionButton
      {...props}
      variant="secondary"
      className={['icon-button', className].filter(Boolean).join(' ')}
    >
      <span aria-hidden="true">{icon}</span>
    </ActionButton>
  );
}
// #endregion icon-button
