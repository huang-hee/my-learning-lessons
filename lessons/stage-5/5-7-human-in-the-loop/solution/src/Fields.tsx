// 参数的输入框和改动对比。这个文件是现成的，练习里不用改。
import type { ReactElement } from 'react';
import { extraFields, toolForm, type Draft, type Fields, type Review } from './contracts.ts';

/** 能改的几项应当是文字。万一不是，照原样显示出来，不留空白 */
export function textOf(value: unknown): string {
  if (value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function FieldInputs(props: {
  review: Review;
  draft: Draft;
  onDraft: (draft: Draft) => void;
}): ReactElement[] {
  const { review, draft, onDraft } = props;
  return toolForm(review.toolName).fields.map(({ name, label, multiline }) => {
    const Input = multiline ? 'textarea' : 'input';
    return (
      <label key={name}>
        {label}
        <Input
          value={textOf(draft.values[name])}
          readOnly={!draft.editing}
          onChange={(event) =>
            onDraft({ ...draft, values: { ...draft.values, [name]: event.target.value } })
          }
        />
      </label>
    );
  });
}

// region changes
/** 审核人改了哪几项。没有改动时不显示 */
export function Changes({
  review,
  values,
}: {
  review: Review;
  values: Fields;
}): ReactElement | null {
  const changed = toolForm(review.toolName).fields.filter(
    ({ name }) => review.original[name] !== values[name],
  );
  if (changed.length === 0) return null;
  return (
    <dl className="changes" aria-label="你的修改">
      {changed.map(({ name, label }) => (
        <div key={name}>
          <dt>{label}</dt>
          <dd>
            <del>{textOf(review.original[name])}</del> <ins>{textOf(values[name])}</ins>
          </dd>
        </div>
      ))}
    </dl>
  );
}
// endregion changes

// region extra-fields
/** 没有输入框、但会一起提交的参数：原样列出来，并提醒审核人 */
export function ExtraFields(props: { toolName: string; values: Fields }): ReactElement | null {
  const extra = extraFields(props.toolName, props.values);
  if (extra.length === 0) return null;
  return (
    <section className="extra" aria-label="没有说明的参数">
      <p>下面的参数页面没有说明，同意之后会一起提交。看不懂它的作用，就先不要同意。</p>
      <pre>{JSON.stringify(Object.fromEntries(extra), null, 2)}</pre>
    </section>
  );
}
// endregion extra-fields
