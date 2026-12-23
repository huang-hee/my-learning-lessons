import { useRef, type ReactElement } from 'react';
import type { Submission } from './contracts.ts';
import { explainResult } from './decision.ts';
import { ReviewForm, type ReviewFormProps } from './ReviewForm.tsx';
import { ReviewResult } from './ReviewResult.tsx';

export type ReviewPanelProps = ReviewFormProps & {
  message: string | null;
  /** 最近一次提交的内容 */
  mine: Submission | undefined;
};

/** 第 4 步：现在换成结果之后，焦点会丢 */
export function ReviewPanel({ message, mine, ...form }: ReviewPanelProps): ReactElement {
  const { review } = form;
  const waiting = review.status === 'waiting_approval';
  const notice = waiting ? message : explainResult(review, mine);
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <>
      {waiting ? <ReviewForm {...form} /> : <ReviewResult review={review} headingRef={heading} />}
      <div role="alert">{notice && <p className="feedback">{notice}</p>}</div>
    </>
  );
}
