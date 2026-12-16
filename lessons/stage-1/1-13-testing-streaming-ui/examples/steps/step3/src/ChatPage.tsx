// 1.7 的参考答案。这节课不改它，只给它写测试；判题会换上判题自带的这一份
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useChatStream } from './useChatStream.ts';

const SCENARIOS = [
  { marker: '[[scenario:slow]]', label: '慢速回复' },
  { marker: '[[scenario:stream-cut]]', label: '中途断流' },
  { marker: '[[scenario:server-error]]', label: '服务端 500' },
];

export function ChatPage() {
  const { messages, status, error, send, stop, retry } = useChatStream();
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const streaming = status === 'streaming';

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (streaming || draft.trim() === '') return;
    send(draft);
    setDraft('');
  }

  // region keyboard
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 输入法组字时按 Enter 是在选字，不能当成发送
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    } else if (event.key === 'Escape' && streaming) {
      event.preventDefault();
      stop();
    }
  }
  // endregion keyboard

  function handleStop() {
    stop();
    // 停止按钮会被换成发送按钮，把焦点放回输入框，键盘用户不用重新找位置
    inputRef.current?.focus();
  }

  function handleRetry() {
    retry();
    inputRef.current?.focus();
  }

  return (
    <main className="chat">
      <header className="chat__header">
        <h1>最小流式对话页</h1>
        <p className="chat__hint">
          在问题里加上标记可以模拟不同情况：
          {SCENARIOS.map(({ marker, label }) => (
            <button
              key={marker}
              type="button"
              className="chat__scenario"
              onClick={() => {
                setDraft((current) => `${marker} ${current}`.trimEnd());
                inputRef.current?.focus();
              }}
            >
              {label}
            </button>
          ))}
        </p>
      </header>

      {/* 生成过程中标记为 busy，读屏软件等整段回复结束后再朗读，而不是每来一片读一次 */}
      <ol className="chat__messages" aria-live="polite" aria-busy={streaming}>
        {messages.map((message, index) => {
          const pending = streaming && index === messages.length - 1;
          return (
            <li key={message.id} className={`message message--${message.role}`}>
              <span className="message__role">{message.role === 'user' ? '你' : '助手'}</span>
              <p className="message__content">
                {message.content || (pending ? '…' : '（没有收到回复）')}
              </p>
            </li>
          );
        })}
      </ol>

      {status === 'error' && (
        <div role="alert" className="chat__error">
          <span>{error}</span>
          <button type="button" onClick={handleRetry}>
            重试
          </button>
        </div>
      )}

      <form className="chat__form" onSubmit={handleSubmit}>
        <label htmlFor="chat-input" className="visually-hidden">
          输入问题
        </label>
        <textarea
          id="chat-input"
          ref={inputRef}
          value={draft}
          rows={3}
          placeholder="输入问题，Enter 发送，Shift + Enter 换行"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        {streaming ? (
          <button type="button" className="chat__stop" onClick={handleStop}>
            停止生成（Esc）
          </button>
        ) : (
          <button type="submit" disabled={draft.trim() === ''}>
            发送
          </button>
        )}
      </form>
    </main>
  );
}
