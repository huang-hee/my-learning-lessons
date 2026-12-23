import type { ComponentProps, ReactElement } from 'react';
import { ActionButton } from './ActionButton.tsx';

type IconButtonProps = ComponentProps<'button'> & { label: string; icon: ReactElement };

export function IconButton({ label, icon, className, ...props }: IconButtonProps): ReactElement {
  void label;

  return (
    <ActionButton
      {...props}
      variant="secondary"
      className={['icon-button', className].filter(Boolean).join(' ')}
    >
      {icon}
    </ActionButton>
  );
}
