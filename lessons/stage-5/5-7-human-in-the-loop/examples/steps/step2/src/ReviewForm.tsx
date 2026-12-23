import type { ReactElement } from 'react';
import type { Clock } from './clock.ts';
import { toolForm, type Decision, type Draft, type Review } from './contracts.ts';
import { Countdown } from './Countdown.tsx';
import { Changes, FieldInputs } from './Fields.tsx';

export type ReviewFormProps = {
  review: Review;
  draft: Draft;
  sending: boolean;
  clock: Clock;
  onDraft: (draft: Draft) => void;
  onDecide: (decision: Decision) => void;
};

/** 第 3 步：现在能用鼠标审批。多出来的参数看不到，提交中焦点会丢，删除没有再确认，到期了还能点 */
export function ReviewForm(props: ReviewFormProps): ReactElement {
  const { review, draft, sending, clock, onDraft, onDecide } = props;
  const form = toolForm(review.toolName);
  return (
    <>
      <FieldInputs review={review} draft={draft} onDraft={onDraft} />
      <Changes review={review} values={draft.values} />
      <Countdown review={review} clock={clock} />
      <div className="actions">
        {!form.confirm && (
          <button
            type="button"
            disabled={sending}
            onClick={() => onDraft({ ...draft, editing: !draft.editing })}
          >
            {draft.editing ? '交还审批' : '接管编辑'}
          </button>
        )}
        <button type="button" disabled={sending} onClick={() => onDecide('reject')}>
          {form.reject}
        </button>
        <button
          type="button"
          className={form.confirm ? 'danger' : 'primary'}
          disabled={sending || draft.editing}
          onClick={() => onDecide('approve')}
        >
          {form.approve}
        </button>
      </div>
    </>
  );
}
