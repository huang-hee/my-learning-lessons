import { useId } from 'react';
import type { InputHTMLAttributes, ReactElement, Ref } from 'react';

export interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'aria-invalid'
> {
  label: string;
  hint?: string;
  error?: string;
  ref?: Ref<HTMLInputElement>;
}

// label 包住输入框，说明和错误放在同一个常驻的容器里，错误出现时会播报
export function TextField({ label, hint, error, ref, ...rest }: TextFieldProps): ReactElement {
  const noteId = useId();
  return (
    <div className="field">
      <label>
        {label}
        <input
          {...rest}
          ref={ref}
          aria-invalid={Boolean(error)}
          aria-describedby={`${rest['aria-describedby'] ?? ''} ${noteId}`.trim()}
        />
      </label>
      <div id={noteId} aria-live="polite">
        <p className="field-hint">{hint}</p>
        <p className="field-error">{error}</p>
      </div>
    </div>
  );
}
