// 1.7 的参考答案。这节课不改它，只给它写测试；判题会换上判题自带的这一份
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

// region describe-errors
/** 浏览器给的错误说明是英文，换成给用户看的话。 */
function describeError(cause: unknown): string {
  // fetch 和读取响应体时的网络故障都是 TypeError
  if (cause instanceof TypeError) return '网络连接中断了，回复可能不完整';
  // 只有 JSON.parse 会抛 SyntaxError
  if (cause instanceof SyntaxError) return '模型返回的数据格式不对，没法解析';
  return cause instanceof Error ? cause.message : String(cause);
}

/** 错误响应的说明：模拟模型、开发服务器和兼容 OpenAI 的服务都把它放在 error.message 里。 */
async function describeHttpError(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    return `模型服务拒绝了请求（${response.status}）：检查 LLM_API_KEY，或去掉 LLM_BASE_URL 切回模拟模型`;
  }
  // 读完响应体，连接才能释放
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  const reason = body?.error?.message;
  return reason ? `服务端返回 ${response.status}：${reason}` : `服务端返回 ${response.status}`;
}
// endregion describe-errors

let lastId = 0;
function createId(): string {
  lastId += 1;
  return `msg-${lastId}`;
}

export function useChatStream({ endpoint = '/api/chat' }: ChatStreamOptions = {}): ChatStream {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [error, setError] = useState<string | null>(null);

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
    setError(null);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await describeHttpError(response));
      if (response.body === null) throw new Error('服务端没有返回内容');

      let finished = false;
      for await (const { data } of readEvents(response.body)) {
        if (data === '[DONE]') {
          finished = true;
          break;
        }
        // data 可能是 null 之类不是对象的 JSON，用 ?. 取，不让它变成看不懂的 TypeError
        const delta = (JSON.parse(data) as ChatCompletionChunk | null)?.choices?.[0]?.delta
          ?.content;
        if (delta) appendToReply(replyId, delta);
      }
      // 流在结束标记之前就断了：回复不完整，要让用户知道
      if (!finished) throw new Error('连接在回复结束前断开了，回复不完整');

      setStatus('idle');
    } catch (cause) {
      // 停止生成或组件卸载导致的中断不是错误，状态已由 stop 处理
      if (controller.signal.aborted) return;
      setStatus('error');
      setError(describeError(cause));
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

  function retry() {
    if (status !== 'error' || controllerRef.current !== null) return;
    const lastQuestion = messages.findLastIndex((message) => message.role === 'user');
    if (lastQuestion === -1) return;

    // 去掉失败的那条回复，用同一个问题重新请求
    const kept = messages.slice(0, lastQuestion + 1);
    const reply: ChatMessage = { id: createId(), role: 'assistant', content: '' };
    setMessages([...kept, reply]);
    void request(
      kept.filter((message) => message.content !== ''),
      reply.id,
    );
  }
  // endregion actions

  return { messages, status, error, send, stop, retry };
}
