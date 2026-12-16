import type { ToolArguments } from './events.ts';
import type { ToolCall } from './runState.ts';
import type { ToolSubmission } from './useRunTools.ts';

// region props
export interface ToolCardProps {
  call: ToolCall;
  /** 任务正在等这个调用的确认（canApprove） */
  canDecide: boolean;
  /** 任务已经结束：没有结果的调用不会再有结果了 */
  runEnded: boolean;
  submission: ToolSubmission;
  onApprove: (args?: ToolArguments) => void;
  onReject: () => void;
}
// endregion props

/**
 * 起始版本：只显示工具名。按课文「动手写」补上状态、参数、结果和确认按钮。
 */
export function ToolCard({ call }: ToolCardProps) {
  return (
    <section aria-label={`工具调用 ${call.name}`} className={`tool-card tool-card--${call.status}`}>
      <header className="tool-card__header">
        <h3 className="tool-card__name">{call.name}</h3>
      </header>
    </section>
  );
}
