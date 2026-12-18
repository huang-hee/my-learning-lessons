import type { ComponentPropsWithoutRef, ReactElement } from 'react';

export type ActionButtonProps = ComponentPropsWithoutRef<'button'> & {
  variant?: 'primary' | 'secondary';
  busy?: boolean;
};

export function ActionButton({ className, children, ...props }: ActionButtonProps): ReactElement {
  const { variant, busy, disabled, ...native } = props;
  void variant;
  void busy;
  void disabled;

  return (
    <button {...native} className={['action-button', className].filter(Boolean).join(' ')}>
      {children}
    </button>
  );
}
