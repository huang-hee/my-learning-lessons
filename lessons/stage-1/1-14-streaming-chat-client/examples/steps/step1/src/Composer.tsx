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
  // 第 6 步：键盘操作。Enter 发送、Shift+Enter 换行、输入法选词时的 Enter 不发送、Esc 停止
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    void event;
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
