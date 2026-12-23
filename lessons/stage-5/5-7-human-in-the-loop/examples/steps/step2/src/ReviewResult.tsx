// 审批有了结果之后显示什么。这个文件是现成的，练习里不用改。
import type { ReactElement, Ref } from 'react';
import { extraFields, toolForm, type Review } from './contracts.ts';
import { textOf } from './Fields.tsx';

// region status-labels
export const statusLabels: Record<Review['status'], string> = {
  waiting_approval: '待确认',
  approved: '已同意',
  rejected: '已拒绝',
  expired: '已超时',
  invalidated: '已失效',
  unknown: '状态未知',
};
// endregion status-labels

function detail(review: Review): string {
  const { title } = toolForm(review.toolName);
  switch (review.status) {
    case 'waiting_approval':
      return '';
    case 'approved':
      if (review.tool === 'completed') return `${title}已完成。`;
      if (review.tool === 'failed') return `${title}失败：${review.error ?? ''}`;
      return review.tool === 'interrupted' ? `${title}没有做完，任务已结束。` : `正在${title}。`;
    case 'rejected':
      return `没有${title}，任务继续往下执行。`;
    case 'expired':
      return `到期没有人处理，按拒绝算，没有${title}。`;
    case 'invalidated':
      return `任务${review.run === 'cancelled' ? '已取消' : '已失败'}，不用再确认，没有${title}。`;
    case 'unknown':
      return '任务记录不完整，补齐之前不能提交决定。';
  }
}

export function ReviewResult(props: {
  review: Review;
  headingRef: Ref<HTMLHeadingElement>;
}): ReactElement {
  const { review, headingRef } = props;
  const { final } = review;
  return (
    <div className="outcome">
      <h3 ref={headingRef} tabIndex={-1}>
        审批结果：{statusLabels[review.status]}
      </h3>
      <p>{detail(review)}</p>
      {final && (
        <dl className="saved-params" aria-label="执行的参数">
          {toolForm(review.toolName).fields.map(({ name, label }) => (
            <div key={name}>
              <dt>{label}</dt>
              <dd>{textOf(final[name])}</dd>
            </div>
          ))}
          {extraFields(review.toolName, final).map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{JSON.stringify(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
