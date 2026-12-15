import { useEffect, useRef, useState } from 'react';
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

/** 「动手写」第 2 步改完的样子：进行中的请求放进 ref，能停止、防重复发送、卸载时中断。出错还不提示。 */
export function useChatStream({ endpoint = '/api/chat' }: ChatStreamOptions = {}): ChatStream {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [error] = useState<string | null>(null);

  // region in-flight
  // 进行中的请求放在 ref 里：它不参与渲染，而且要在同一次事件里立刻可见。
  // 如果用 status 判断「是否正在生成」，同一时刻连点两次时两次读到的都是旧的 idle
  const controllerRef = useRef<AbortController | null>(null);

  // 组件卸载时中断请求，不让流继续往一个已经不存在的组件里写
  useEffect(() => () => controllerRef.current?.abort(), []);
  // endregion in-flight

  // region request
  async function request(history: ChatMessage[], replyId: string) {
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('streaming');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
        }),
        signal: controller.signal,
      });

      for await (const { data } of readEvents(response.body!)) {
        if (data === '[DONE]') break;
        // data 可能是 null 之类不是对象的 JSON，用 ?. 取，不让它变成看不懂的 TypeError
        const delta = (JSON.parse(data) as ChatCompletionChunk | null)?.choices?.[0]?.delta
          ?.content;
        if (delta) appendToReply(replyId, delta);
      }
      setStatus('idle');
    } catch {
      // 停止生成或组件卸载导致的中断不是错误，状态已由 stop 处理
      if (controller.signal.aborted) return;
      // TODO：出错时要进入 error 并给出说明
      setStatus('idle');
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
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

  // region actions
  function send(text: string) {
    const content = text.trim();
    if (content === '' || controllerRef.current !== null) return;

    const question: ChatMessage = { id: createId(), role: 'user', content };
    const reply: ChatMessage = { id: createId(), role: 'assistant', content: '' };
    // 空的助手消息（比如出错前一个字都没收到）不发给模型
    const history = [...messages.filter((message) => message.content !== ''), question];
    setMessages([...messages, question, reply]);
    void request(history, reply.id);
  }

  function stop() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('idle');
  }
  // endregion actions

  function retry() {
    // TODO：用同一个问题重新请求
  }

  return { messages, status, error, send, stop, retry };
}
