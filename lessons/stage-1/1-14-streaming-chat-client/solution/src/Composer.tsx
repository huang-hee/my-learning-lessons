import { useState, type FormEvent, type KeyboardEvent } from 'react';

// region props
export interface ComposerProps {
  canSend: boolean;
  canStop: boolean;
  /** 发出这段文字；返回 false 表示没发出，输入框里的字留着 */
  onSend: (text: string) => boolean;
  onStop: () => void;
}
// endregion props

export function Composer({ canSend, canStop, onSend, onStop }: ComposerProps) {
  const [text, setText] = useState('');

  function submit() {
    if (onSend(text)) setText('');
  }

  // region keys
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape' && canStop) {
      event.preventDefault();
      onStop();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey) return; // Shift+Enter 照常换行
    // 输入法正在选词时的 Enter 是确认候选词，不是发送。compositionend 可能先于这个 keydown 派发，
    // 这时 isComposing 已经是 false，但 keyCode 仍是 229（按键已交给输入法处理），两个都要看
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  }
  // endregion keys

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit();
  }

  return (
    <form className="composer" onSubmit={onSubmit}>
      <textarea
        className="composer__input"
        aria-label="输入消息"
        placeholder="输入消息，Enter 发送，Shift+Enter 换行"
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="composer__actions">
        {canStop && (
          <button type="button" className="secondary" onClick={onStop}>
            停止
          </button>
        )}
        <button type="submit" disabled={!canSend}>
          发送
        </button>
      </div>
    </form>
  );
}
