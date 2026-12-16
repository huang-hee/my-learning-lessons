import { useState, type FocusEvent, type ReactNode } from 'react';
import { sameOriginApi, type AgentApi } from './agentApi.ts';
import { ChatItemView } from './ChatItemView.tsx';
import { Composer } from './Composer.tsx';
import { canApprove, type RunState } from './runState.ts';
import { buildTimeline, type ChatItem } from './timeline.ts';
import { useChat } from './useChat.ts';
import type { Connection } from './useRunEvents.ts';
import { VirtualList } from './VirtualList.tsx';

// region props
/** 输入框上方的快捷提问：示例页用它们触发模拟模型的各个场景 */
export interface Suggestion {
  label: string;
  input: string;
}

export interface AppProps {
  /** 默认和页面同源，由开发服务器转发并补上密钥；判题时直接连假服务 */
  api?: AgentApi;
  suggestions?: readonly Suggestion[];
  /** 标题栏右侧的按钮：示例页放断网、刷新这类演示工具 */
  toolbar?: ReactNode;
}
// endregion props

// region status
/** 任务进行到哪了：和连接状态分开显示 */
function runStatusText(run: RunState, hasRun: boolean): string | null {
  if (!hasRun) return null;
  switch (run.status) {
    case 'queued':
    case 'running':
      return '正在生成…';
    case 'waiting_approval':
      return '等待确认工具调用';
    default:
      return null;
  }
}

/** 连接怎么样了：断线重连时任务照常在服务端执行，所以只是一条提示，不替换任务状态 */
function ConnectionBanner({ connection }: { connection: Connection }) {
  if (connection.status === 'retrying') {
    return <p className="banner banner--warn">连接断开，正在重连…</p>;
  }
  if (connection.status === 'failed') {
    return (
      <p className="banner banner--error" role="alert">
        收不到任务的进展了：{connection.error}
      </p>
    );
  }
  return null;
}
// endregion status

// region announce
/** 给读屏软件的播报：回复完成时整段读一次，生成过程中不播报 */
function announcementOf(run: RunState): string {
  if (run.status === 'completed') return `回复完成：${run.output ?? ''}`;
  if (run.status === 'cancelled') return '已停止生成';
  return '';
}
// endregion announce

// region keep-mounted
/** 等待确认的卡片和焦点所在的项一直挂载：滚出视口时卸载，会丢掉改到一半的参数和焦点 */
function keepMountedIndexes(items: ChatItem[], run: RunState, focusedKey: string | null) {
  const indexes: number[] = [];
  items.forEach((item, index) => {
    const waiting = item.kind === 'tool' && item.current && canApprove(run, item.call.callId);
    if (waiting || item.key === focusedKey) indexes.push(index);
  });
  return indexes;
}
// endregion keep-mounted

export function App({ api = sameOriginApi, suggestions = [], toolbar }: AppProps) {
  const chat = useChat(api);
  const items = buildTimeline(chat);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const hasRun = chat.turns.at(-1)?.runId != null;
  const status = runStatusText(chat.run, hasRun);
  const waiting = chat.run.status === 'waiting_approval';

  // region focus
  function onFocus(event: FocusEvent<HTMLElement>) {
    const index = Number(event.target.closest('[data-index]')?.getAttribute('data-index'));
    setFocusedKey(items[index]?.key ?? null);
  }

  function onBlur(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null);
  }
  // endregion focus

  return (
    <div className="chat">
      <header className="chat__header">
        <h1>流式对话</h1>
        {toolbar}
      </header>

      <main className="chat__main" onFocus={onFocus} onBlur={onBlur}>
        {/* 提示条浮在对话记录上面，出现、消失都不改变列表的高度 */}
        <div className="chat__banners">
          <ConnectionBanner connection={chat.connection} />
          {chat.notice !== null && (
            <p className="banner banner--error" role="alert">
              {chat.notice}
            </p>
          )}
        </div>
        {chat.restoring ? (
          <p className="chat__empty">正在读取之前的对话…</p>
        ) : items.length === 0 ? (
          <p className="chat__empty">有什么可以帮你？</p>
        ) : (
          <VirtualList
            count={items.length}
            getKey={(index) => items[index]!.key}
            estimateHeight={80}
            className="chat__list"
            label="对话记录"
            keepMounted={keepMountedIndexes(items, chat.run, focusedKey)}
            jumpLabel={waiting ? '有工具调用等待确认 ↓' : undefined}
            renderItem={(index) => (
              <ChatItemView
                item={items[index]!}
                run={chat.run}
                tools={chat.tools}
                canSend={chat.canSend}
                onRetry={chat.retry}
                onResend={chat.send}
              />
            )}
          />
        )}
      </main>

      <footer className="chat__footer">
        {/* 状态行一直占着位置：有字没字，输入区的高度都不变 */}
        <p className="chat__status" role="status">
          {status}
        </p>
        {suggestions.length > 0 && (
          <div className="chat__suggestions">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.input}
                type="button"
                className="chip"
                disabled={!chat.canSend}
                onClick={() => chat.send(suggestion.input)}
              >
                {suggestion.label}
              </button>
            ))}
          </div>
        )}
        <Composer
          canSend={chat.canSend}
          canStop={chat.canStop}
          onSend={chat.send}
          onStop={chat.stop}
        />
      </footer>

      <p className="visually-hidden" aria-live="polite">
        {announcementOf(chat.run)}
      </p>
    </div>
  );
}
