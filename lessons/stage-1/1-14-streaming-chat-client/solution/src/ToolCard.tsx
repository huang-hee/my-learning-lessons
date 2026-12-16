// 来自 1.10 的参考答案，原样带过来。
import { useEffect, useRef, useState } from 'react';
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

// region editable
/** 能改的参数：只开放字符串字段，别的类型原样保留 */
function editableFields(args: ToolArguments | null): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(args ?? {})) {
    if (typeof value === 'string') fields[key] = value;
  }
  return fields;
}
// endregion editable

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
  // region draft
  // 正在修改的参数；null 表示没在改
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const editing = canDecide && draft !== null;
  // endregion draft

  // region focus
  // 确认按钮消失时（批准、拒绝，或者在别处处理了），如果焦点原本在卡片里，就把它放回卡片上；
  // 不然它会落到 body：读屏软件不知道发生了什么，按 Enter、空格也没有反应
  const cardRef = useRef<HTMLElement>(null);
  const decidingRef = useRef(canDecide);
  useEffect(() => {
    const wasDeciding = decidingRef.current;
    decidingRef.current = canDecide;
    if (!wasDeciding || canDecide) return;
    const active = document.activeElement;
    if (active === null || active === document.body || cardRef.current?.contains(active)) {
      cardRef.current?.focus();
    }
  }, [canDecide]);
  // endregion focus

  // region submit
  function approve() {
    if (submission.pending) return;
    // 改过参数时发完整的参数对象：服务端用它整个替换原参数，只发改过的字段会缺字段
    onApprove(editing ? { ...call.arguments, ...draft } : undefined);
  }

  function reject() {
    if (submission.pending) return;
    onReject();
  }

  function toggleEditing() {
    if (submission.pending) return;
    setDraft(editing ? null : editableFields(call.arguments));
  }
  // endregion submit

  // region args-view
  const argsView = editing ? (
    <div className="tool-card__form">
      {Object.entries(draft).map(([key, value]) => (
        <label key={key} className="tool-card__field">
          <span>{key}</span>
          <input
            value={value}
            aria-invalid={submission.invalidFields.includes(key)}
            onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
          />
        </label>
      ))}
    </div>
  ) : (
    <pre className="tool-card__args">{formatArguments(call)}</pre>
  );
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
      <button
        type="button"
        className="secondary"
        aria-disabled={submission.pending}
        onClick={toggleEditing}
      >
        {editing ? '取消修改' : '修改参数'}
      </button>
    </div>
  );
  // endregion actions

  // region render
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      aria-label={`工具调用 ${call.name}`}
      className={`tool-card tool-card--${call.status}`}
    >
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
