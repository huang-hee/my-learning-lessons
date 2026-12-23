import type { ComponentProps, ReactElement } from 'react';

export type TextFieldProps = Omit<ComponentProps<'input'>, 'id' | 'aria-invalid'> & {
  label: string;
  /** 一直显示的填写说明 */
  hint?: string;
  /** 有值就表示这一项填错了 */
  error?: string;
};

export function TextField({ label, hint, error, ...props }: TextFieldProps): ReactElement {
  return (
    <div className="field">
      <span>{label}</span>
      <input {...props} />
      {hint && <p className="field-hint">{hint}</p>}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}
