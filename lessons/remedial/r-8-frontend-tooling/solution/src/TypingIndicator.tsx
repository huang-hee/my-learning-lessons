import { memo } from 'react';

export interface TypingIndicatorProps {
  /** 读屏软件读出的文字 */
  label?: string;
}

/**
 * 「正在生成」的三个跳动的点。回复逐字更新时消息列表每来一片就重新渲染一次，
 * 它的属性不变，用 memo 跳过这些渲染。
 */
export const TypingIndicator = memo(function TypingIndicator({
  label = '正在生成',
}: TypingIndicatorProps) {
  return (
    <span className="mll-typing" role="status" aria-label={label}>
      <span className="mll-typing__dot" />
      <span className="mll-typing__dot" />
      <span className="mll-typing__dot" />
    </span>
  );
});
