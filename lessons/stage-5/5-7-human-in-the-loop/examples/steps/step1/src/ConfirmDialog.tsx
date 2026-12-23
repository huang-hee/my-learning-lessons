import type { ReactElement, ReactNode } from 'react';

type ConfirmDialogProps = {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
  children: ReactNode;
};

/** 第 3 步：不能撤销的操作再确认一次 */
export function ConfirmDialog(props: ConfirmDialogProps): ReactElement | null {
  void props;
  return null;
}
