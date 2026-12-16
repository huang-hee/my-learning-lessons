import { canApprove, type RunState } from './runState.ts';
import { describeRunError } from './runErrors.ts';
import { StreamingMarkdown } from './StreamingMarkdown.tsx';
import type { ChatItem } from './timeline.ts';
import { ToolCard } from './ToolCard.tsx';
import { idleSubmission, type RunTools } from './useRunTools.ts';

// region props
export interface ChatItemViewProps {
  item: ChatItem;
  /** 当前这一轮的任务状态：判断卡片能不能确认 */
  run: RunState;
  tools: RunTools;
  /** 现在能不能发新消息：「重试」「重新发送」按它决定能不能点 */
  canSend: boolean;
  onRetry: () => void;
  onResend: (input: string) => void;
}
// endregion props

/** 模拟模型按输入里的 [[scenario:名称]] 选场景；显示时去掉这个标记，单独标出场景名 */
function splitScenario(text: string): { scenario: string | null; text: string } {
  const match = /^\s*\[\[scenario:([\w-]+)\]\]\s*/.exec(text);
  return match === null
    ? { scenario: null, text }
    : { scenario: match[1]!, text: text.slice(match[0].length) };
}

function UserMessage({
  item,
  onRetry,
}: {
  item: Extract<ChatItem, { kind: 'user' }>;
  onRetry: () => void;
}) {
  const { scenario, text } = splitScenario(item.text);
  const turn = item.turn;
  return (
    <div className="message message--user">
      <p className="message__text">
        {scenario !== null && <span className="message__scenario">场景 {scenario}</span>}
        {text}
      </p>
      {turn?.delivery === 'sending' && <p className="message__meta">发送中…</p>}
      {turn?.delivery === 'failed' && (
        <p className="message__meta message__meta--error">
          没有发出去：{turn.deliveryError}
          {item.latest && (
            <button type="button" className="link" onClick={onRetry}>
              重试
            </button>
          )}
        </p>
      )}
    </div>
  );
}

// region tool-item
function ToolItem({
  item,
  run,
  tools,
}: {
  item: Extract<ChatItem, { kind: 'tool' }>;
  run: RunState;
  tools: RunTools;
}) {
  const { call, current } = item;
  // 之前各轮的卡片只用来看：它们的任务已经结束，提交情况也不属于当前的 useRunTools
  return (
    <ToolCard
      call={call}
      canDecide={current && canApprove(run, call.callId)}
      runEnded={item.runEnded}
      submission={current ? tools.submissionOf(call.callId) : idleSubmission}
      onApprove={(args) => tools.approve(call.callId, args)}
      onReject={() => tools.reject(call.callId)}
    />
  );
}
// endregion tool-item

/** 对话记录里的一项 */
export function ChatItemView({ item, run, tools, canSend, onRetry, onResend }: ChatItemViewProps) {
  switch (item.kind) {
    case 'user':
      return <UserMessage item={item} onRetry={onRetry} />;
    case 'assistant':
      return (
        <div className="message message--assistant markdown">
          <StreamingMarkdown text={item.text} streaming={item.streaming} />
        </div>
      );
    case 'tool':
      return <ToolItem item={item} run={run} tools={tools} />;
    case 'tool-result':
      return (
        <section className="tool-result" aria-label={`工具结果 ${item.name}`}>
          <h3 className="tool-result__name">{item.name}</h3>
          <pre className="tool-result__content">{item.content}</pre>
        </section>
      );
    case 'ended':
      return item.status === 'cancelled' ? (
        <p className="ended ended--cancelled">已停止</p>
      ) : (
        <div className="ended ended--failed" role="alert">
          <span>{describeRunError(item.error)}</span>
          <button
            type="button"
            className="secondary"
            aria-disabled={!canSend}
            onClick={() => {
              if (canSend) onResend(item.input);
            }}
          >
            重新发送
          </button>
        </div>
      );
  }
}
