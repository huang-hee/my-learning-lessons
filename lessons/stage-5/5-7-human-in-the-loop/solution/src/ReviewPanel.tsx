// region imports
import { useCallback, useLayoutEffect, useRef, type ReactElement } from 'react';
import type { Submission } from './contracts.ts';
import { explainResult } from './decision.ts';
import { ReviewForm, type ReviewFormProps } from './ReviewForm.tsx';
import { ReviewResult } from './ReviewResult.tsx';
// endregion imports

// region props
export type ReviewPanelProps = ReviewFormProps & {
  message: string | null;
  /** 最近一次提交的内容 */
  mine: Submission | undefined;
};
// endregion props

// region panel
export function ReviewPanel({ message, mine, ...form }: ReviewPanelProps): ReactElement {
  const { review } = form;
  const waiting = review.status === 'waiting_approval';
  // 有了结果就说结果和自己提交的差在哪里，提交时的提示不再有用
  const notice = waiting ? message : explainResult(review, mine);
  const heading = useRef<HTMLHeadingElement>(null);
  const hadFocus = useRef(false);

  // ref 的清理函数在元素移出页面之前执行，这时还查得到焦点在不在表单里
  const watchFocus = useCallback((element: HTMLDivElement) => {
    return () => {
      hadFocus.current = element.contains(document.activeElement);
    };
  }, []);

  useLayoutEffect(() => {
    if (!waiting && hadFocus.current) heading.current?.focus();
    hadFocus.current = false;
  }, [waiting]);

  // endregion panel

  // region panel-view
  return (
    <>
      {waiting ? (
        <div ref={watchFocus}>
          <ReviewForm {...form} />
        </div>
      ) : (
        <ReviewResult review={review} headingRef={heading} />
      )}
      <div role="alert">{notice && <p className="feedback">{notice}</p>}</div>
    </>
  );
}
// endregion panel-view
