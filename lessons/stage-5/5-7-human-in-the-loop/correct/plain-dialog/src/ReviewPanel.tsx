import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { Submission } from './contracts.ts';
import { explainResult } from './decision.ts';
import { ReviewForm, type ReviewFormProps } from './ReviewForm.tsx';
import { ReviewResult } from './ReviewResult.tsx';

export type ReviewPanelProps = ReviewFormProps & {
  message: string | null;
  mine: Submission | undefined;
};

/** 被移走之前看一眼焦点在不在里面 */
function Leaving(props: { onLeave: (focused: boolean) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const { onLeave, children } = props;
  useLayoutEffect(() => {
    const element = box.current;
    return () => onLeave(element?.matches(':focus-within') ?? false);
  }, [onLeave]);
  return <div ref={box}>{children}</div>;
}

export function ReviewPanel({ message, mine, ...form }: ReviewPanelProps): ReactElement {
  const { review } = form;
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const onLeave = useCallback((focused: boolean) => {
    moveFocus.current = focused;
  }, []);

  useEffect(() => {
    if (moveFocus.current) heading.current?.focus();
    moveFocus.current = false;
  }, [review.status]);

  if (review.status === 'waiting_approval') {
    return (
      <>
        <Leaving onLeave={onLeave}>
          <ReviewForm {...form} />
        </Leaving>
        <p role="alert">{message}</p>
      </>
    );
  }
  return (
    <>
      <ReviewResult review={review} headingRef={heading} />
      <p role="alert">{explainResult(review, mine)}</p>
    </>
  );
}
