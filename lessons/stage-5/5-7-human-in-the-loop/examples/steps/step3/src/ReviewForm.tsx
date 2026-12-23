// region imports
import { useState, type ReactElement, type ReactNode } from 'react';
import type { Clock } from './clock.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { nameOf, toolForm, type Decision, type Draft, type Review } from './contracts.ts';
import { Countdown, useDue } from './Countdown.tsx';
import { Changes, ExtraFields, FieldInputs } from './Fields.tsx';
// endregion imports

// region props
export type ReviewFormProps = {
  review: Review;
  draft: Draft;
  sending: boolean;
  clock: Clock;
  onDraft: (draft: Draft) => void;
  onDecide: (decision: Decision) => void;
};
// endregion props

// region action
type ActionProps = {
  blocked: boolean;
  onPress: () => void;
  className?: string;
  children: ReactNode;
};

/** 不可用时仍然能聚焦：提交中的按钮正拿着焦点，换成原生 disabled 焦点就丢了 */
function Action({ blocked, onPress, className, children }: ActionProps): ReactElement {
  return (
    <button
      type="button"
      className={className}
      aria-disabled={blocked}
      onClick={() => {
        if (!blocked) onPress();
      }}
    >
      {children}
    </button>
  );
}
// endregion action

// region form
export function ReviewForm(props: ReviewFormProps): ReactElement {
  const { review, draft, sending, clock, onDraft, onDecide } = props;
  const form = toolForm(review.toolName);
  const blocked = useDue(review, clock) || sending;
  const [confirming, setConfirming] = useState(false);
  // endregion form

  // region form-view
  return (
    <>
      <FieldInputs review={review} draft={draft} onDraft={onDraft} />
      <Changes review={review} values={draft.values} />
      <ExtraFields toolName={review.toolName} values={draft.values} />
      <Countdown review={review} clock={clock} />
      {draft.editing && <p className="hint">改完点「交还审批」，核对之后再同意。</p>}
      <div className="actions">
        {!form.confirm && (
          <Action blocked={blocked} onPress={() => onDraft({ ...draft, editing: !draft.editing })}>
            {draft.editing ? '交还审批' : '接管编辑'}
          </Action>
        )}
        <Action blocked={blocked} onPress={() => onDecide('reject')}>
          {form.reject}
        </Action>
        <Action
          className={form.confirm ? 'danger' : 'primary'}
          blocked={blocked || draft.editing}
          onPress={() => (form.confirm ? setConfirming(true) : onDecide('approve'))}
        >
          {form.approve}
        </Action>
      </div>
      {form.confirm && confirming && (
        <ConfirmDialog
          title={nameOf(review)}
          confirmLabel={form.confirm.label}
          onBack={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            if (!blocked) onDecide('approve');
          }}
        >
          <p>{form.confirm.text}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
// endregion form-view
