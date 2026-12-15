import { useState } from 'react';
import { readEvents } from './readEvents.ts';

// region types
export type ChatStatus = 'idle' | 'streaming' | 'error';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatStream {
  messages: ChatMessage[];
  /** idle：可以发送；streaming：正在生成；error：上一次请求失败 */
  status: ChatStatus;
  /** status 为 error 时给用户看的说明；服务端返回错误状态码时要带上状态码，如「服务端返回 500」 */
  error: string | null;
  /** 发送一个问题；正在生成时忽略 */
  send: (text: string) => void;
  /** 停止生成：中断请求，已收到的文字保留 */
  stop: () => void;
  /** 出错后用同一个问题重新请求 */
  retry: () => void;
}

export interface ChatStreamOptions {
  /** 默认 /api/chat，由开发服务器转发给模型服务 */
  endpoint?: string;
}
// endregion types

/** 模型流式接口每一片的结构，这里只关心文字增量。 */
interface ChatCompletionChunk {
  choices?: { delta?: { content?: string | null } }[];
}

let lastId = 0;
function createId(): string {
  lastId += 1;
  return `msg-${lastId}`;
}

/**
 * 起始版本：能发出请求，但要等整段回复都到了才一次性显示，
 * 不能停止，出错时也不提示。按课文「动手写」把它改成真正的流式对话：
 * 1. 每收到一片就追加到助手消息上；
 * 2. stop 用 AbortController 中断请求，已收到的文字保留，状态回到 idle；
 * 3. 服务端返回错误状态码、流在 [DONE] 之前断开时进入 error，retry 用同一个问题重新请求；
 * 4. 正在生成时忽略再次发送；组件卸载时中断请求。
 */
export function useChatStream({ endpoint = '/api/chat' }: ChatStreamOptions = {}): ChatStream {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [error] = useState<string | null>(null);

  // region starter-request
  async function request(history: ChatMessage[], replyId: string) {
    setStatus('streaming');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
        }),
      });

      let text = '';
      for await (const { data } of readEvents(response.body!)) {
        if (data === '[DONE]') break;
        text += (JSON.parse(data) as ChatCompletionChunk).choices?.[0]?.delta?.content ?? '';
      }
      setMessages((current) =>
        current.map((message) =>
          message.id === replyId ? { ...message, content: text } : message,
        ),
      );
    } catch {
      // TODO：出错时要进入 error 并给出说明
    }
    setStatus('idle');
  }
  // endregion starter-request

  function send(text: string) {
    const content = text.trim();
    if (content === '') return;

    const question: ChatMessage = { id: createId(), role: 'user', content };
    const reply: ChatMessage = { id: createId(), role: 'assistant', content: '' };
    const history = [...messages.filter((message) => message.content !== ''), question];
    setMessages([...messages, question, reply]);
    void request(history, reply.id);
  }

  function stop() {
    // TODO：中断请求
  }

  function retry() {
    // TODO：用同一个问题重新请求
  }

  return { messages, status, error, send, stop, retry };
}
