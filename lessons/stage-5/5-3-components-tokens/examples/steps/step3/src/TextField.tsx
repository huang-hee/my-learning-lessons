// #region text-field-props
import { useId } from 'react';
import type { ComponentProps, ReactElement } from 'react';

export type TextFieldProps = Omit<ComponentProps<'input'>, 'id' | 'aria-invalid'> & {
  label: string;
  /** 一直显示的填写说明 */
  hint?: string;
  /** 有值就表示这一项填错了 */
  error?: string;
};
// #endregion text-field-props

// #region text-field
export function TextField({
  label,
  hint,
  error,
  className,
  'aria-describedby': describedBy,
  ...props
}: TextFieldProps): ReactElement {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const descriptions = [describedBy, hint && hintId, error && errorId].filter(Boolean).join(' ');

  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      <input
        {...props}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={descriptions || undefined}
      />
      {hint && (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}
// #endregion text-field
