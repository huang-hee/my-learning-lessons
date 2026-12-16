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

// region status-label
/** 卡片上的状态文字。批准之后到有结果之前都是「执行中」：点了批准不等于执行成功 */
export function statusLabel(call: ToolCall, runEnded: boolean): string {
  switch (call.status) {
    case 'waiting_approval':
      return runEnded ? '未执行' : '等待确认';
    case 'requested':
    case 'approved':
      return runEnded ? '未完成' : '执行中';
    case 'rejected':
      return '已拒绝';
    case 'completed':
      return '成功';
    case 'failed':
      return call.error?.code === 'tool_rejected' ? '已拒绝' : '失败';
  }
}
// endregion status-label

// region format
/** 参数按 JSON 文本显示；不是合法 JSON 时显示原文。都当文本渲染，不当 HTML */
function formatArguments(call: ToolCall): string {
  if (call.arguments === null) return call.rawArguments ?? '';
  return JSON.stringify(call.arguments, null, 2);
}
// endregion format

// region component
export function ToolCard({
  call,
  canDecide,
  runEnded,
  submission,
  onApprove,
  onReject,
}: ToolCardProps) {
  const label = statusLabel(call, runEnded);
  // endregion component

  // region submit
  function approve() {
    if (submission.pending) return;
    onApprove();
  }

  function reject() {
    if (submission.pending) return;
    onReject();
  }
  // endregion submit

  // region args-view
  const argsView = <pre className="tool-card__args">{formatArguments(call)}</pre>;
  // endregion args-view

  // region actions
  // 提交期间用 aria-disabled 而不是 disabled：按钮还能拿着焦点，键盘用户的位置不丢
  const actions = canDecide && (
    <div className="tool-card__actions">
      <button type="button" aria-disabled={submission.pending} onClick={approve}>
        批准
      </button>
      <button
        type="button"
        className="secondary"
        aria-disabled={submission.pending}
        onClick={reject}
      >
        拒绝
      </button>
    </div>
  );
  // endregion actions

  // region render
  return (
    <section aria-label={`工具调用 ${call.name}`} className={`tool-card tool-card--${call.status}`}>
      <header className="tool-card__header">
        <h3 className="tool-card__name">{call.name}</h3>
        <span className="tool-card__status">{label}</span>
      </header>

      {argsView}
      {call.status === 'completed' && (
        <pre className="tool-card__result">{JSON.stringify(call.result, null, 2)}</pre>
      )}
      {call.status === 'failed' && call.error?.code !== 'tool_rejected' && (
        <p className="tool-card__error">{call.error?.message}</p>
      )}
      {submission.error !== null && (
        <p role="alert" className="tool-card__alert">
          {submission.error}
        </p>
      )}
      {actions}
      {submission.pending && <p className="tool-card__pending">正在提交…</p>}
    </section>
  );
  // endregion render
}
