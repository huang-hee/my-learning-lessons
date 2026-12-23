import type { ComponentProps, ReactElement } from 'react';

export type ActionButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'danger';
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
