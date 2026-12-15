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

/** 「动手写」第 1 步改完的样子：每收到一片就追加到助手消息上。还不能停止，出错也不提示。 */
export function useChatStream({ endpoint = '/api/chat' }: ChatStreamOptions = {}): ChatStream {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [error] = useState<string | null>(null);

  // region request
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

      for await (const { data } of readEvents(response.body!)) {
        if (data === '[DONE]') break;
        // data 可能是 null 之类不是对象的 JSON，用 ?. 取，不让它变成看不懂的 TypeError
        const delta = (JSON.parse(data) as ChatCompletionChunk | null)?.choices?.[0]?.delta
          ?.content;
        if (delta) appendToReply(replyId, delta);
      }
    } catch {
      // TODO：出错时要进入 error 并给出说明
    }
    setStatus('idle');
  }
  // endregion request

  // region append
  function appendToReply(replyId: string, delta: string) {
    // 流是异步一片片到的，用函数式更新拿到最新的列表；
    // 直接用这次渲染里的 messages，每一片都会覆盖掉前一片
    setMessages((current) =>
      current.map((message) =>
        message.id === replyId ? { ...message, content: message.content + delta } : message,
      ),
    );
  }
  // endregion append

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
