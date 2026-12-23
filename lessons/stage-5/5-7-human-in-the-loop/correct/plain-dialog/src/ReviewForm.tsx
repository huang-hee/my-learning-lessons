import { useState, type ComponentProps, type ReactElement } from 'react';
import type { Clock } from './clock.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { nameOf, toolForm, type Decision, type Draft, type Review } from './contracts.ts';
import { Countdown, useDue } from './Countdown.tsx';
import { Changes, ExtraFields, FieldInputs } from './Fields.tsx';

export type ReviewFormProps = {
  review: Review;
  draft: Draft;
  sending: boolean;
  clock: Clock;
  onDraft: (draft: Draft) => void;
  onDecide: (decision: Decision) => void;
};

/** 不可用时去掉点击处理，标出不可用，但不加 disabled */
function press(run: () => void, allowed: boolean): ComponentProps<'button'> {
  return allowed ? { type: 'button', onClick: run } : { type: 'button', 'aria-disabled': true };
}

export function ReviewForm(props: ReviewFormProps): ReactElement {
  const ready = !useDue(props.review, props.clock) && !props.sending;
  const Buttons = toolForm(props.review.toolName).confirm ? RiskyButtons : EditableButtons;
  return (
    <section aria-label="审批">
      <FieldInputs {...props} />
      <Changes review={props.review} values={props.draft.values} />
      <ExtraFields toolName={props.review.toolName} values={props.draft.values} />
      <Buttons {...props} ready={ready} />
      <Countdown review={props.review} clock={props.clock} />
    </section>
  );
}

type ButtonsProps = ReviewFormProps & { ready: boolean };

function EditableButtons({ review, draft, ready, onDraft, onDecide }: ButtonsProps): ReactElement {
  const form = toolForm(review.toolName);
  const { editing } = draft;
  return (
    <div className="actions">
      <button {...press(() => onDraft({ ...draft, editing: !editing }), ready)}>
        {editing ? '交还审批' : '接管编辑'}
      </button>
      <button {...press(() => onDecide('reject'), ready)}>{form.reject}</button>
      <button {...press(() => onDecide('approve'), ready && !editing)}>{form.approve}</button>
    </div>
  );
}

function RiskyButtons({ review, ready, onDecide }: ButtonsProps): ReactElement {
  const form = toolForm(review.toolName);
  const [asking, setAsking] = useState(false);
  return (
    <div className="actions">
      <button {...press(() => onDecide('reject'), ready)}>{form.reject}</button>
      <button {...press(() => setAsking(true), ready)}>{form.approve}</button>
      {asking && form.confirm && (
        <ConfirmDialog
          title={nameOf(review)}
          confirmLabel={form.confirm.label}
          onBack={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            if (ready) onDecide('approve');
          }}
        >
          <p>{form.confirm.text}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
