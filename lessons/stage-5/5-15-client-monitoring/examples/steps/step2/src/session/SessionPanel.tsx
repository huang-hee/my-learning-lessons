// 会话：提问，看回答一段一段出来。练习里不用改。
import { useRef, useState } from 'react';
import type { Gateway } from '../gateway/gateway.ts';

type Props = { gateway: Gateway; onAction: (name: string, data?: Record<string, unknown>) => void };

const QUESTION = '员工张伟，电话 13800138000，去杭州住两晚能报销多少？';

export function SessionPanel({ gateway, onAction }: Props) {
  const [question, setQuestion] = useState(QUESTION);
  const [answer, setAnswer] = useState('');
  const [state, setState] = useState<'idle' | 'running' | 'failed'>('idle');
  const active = useRef<AbortController | null>(null);

  async function ask() {
    const controller = new AbortController();
    active.current = controller;
    setAnswer('');
    setState('running');
    // region question
    // 只报长度。问题本身不离开这个函数
    onAction('question_sent', { chars: question.length });
    // endregion question
    try {
      await gateway.reply(question, (text) => setAnswer((said) => said + text), controller.signal);
      setState('idle');
    } catch {
      setState('failed');
    }
  }

  return (
    <section className="panel" aria-labelledby="session-title">
      <h2 id="session-title">会话</h2>
      <label>
        问题
        <textarea value={question} onChange={(event) => setQuestion(event.target.value)} />
      </label>
      <div className="row">
        <button type="button" disabled={state === 'running'} onClick={() => void ask()}>
          发送
        </button>
        <button
          type="button"
          disabled={state !== 'running'}
          onClick={() => active.current?.abort()}
        >
          停止
        </button>
        <button type="button" onClick={() => onAction('citation_opened', { position: 1 })}>
          打开出处
        </button>
      </div>
      <p className="answer">{answer}</p>
      {state === 'failed' && <p role="alert">回答中断了，已收到的内容保留</p>}
    </section>
  );
}
