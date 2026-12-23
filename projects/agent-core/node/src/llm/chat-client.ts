import type { Config } from '../config.ts';
import { ReplyAccumulator, type ModelReply } from './accumulator.ts';
import { EventTooLargeError, readSseData } from './sse.ts';

/** 发给模型的消息，格式与 OpenAI Chat Completions 一致。 */
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: {
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
      }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export type ModelErrorCode =
  'llm_timeout' | 'llm_rate_limited' | 'llm_error' | 'llm_stream_interrupted';

export class ModelError extends Error {
  readonly code: ModelErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ModelErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/** 一次回复的文字和工具参数合计的上限（字节），避免异常的模型服务占满内存。 */
const MAX_REPLY_BYTES = 4 * 1024 * 1024;

export interface ChatRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  /** 任务被取消时触发，请求立即中止。 */
  signal: AbortSignal;
  onTextDelta: (text: string) => void;
}

// region 请求模型
/**
 * 发起一次流式请求，边收边把文字交给 onTextDelta，结束后返回完整的回复。
 * 超时覆盖整个过程（包括读流），用单独的超时信号，才能区分「超时」和「被取消」。
 */
export async function streamChat(llm: Config['llm'], request: ChatRequest): Promise<ModelReply> {
  const timeout = AbortSignal.timeout(llm.timeoutMs);
  const signal = AbortSignal.any([request.signal, timeout]);
  let connected = false;

  try {
    const response = await fetch(`${llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(llm.apiKey === '' ? {} : { Authorization: `Bearer ${llm.apiKey}` }),
      },
      body: JSON.stringify({
        model: llm.model,
        messages: request.messages,
        tools: request.tools,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal,
    });

    // 出错时不读响应体，但要明确丢弃它，否则连接要等垃圾回收才释放
    if (response.status === 429) {
      await response.body?.cancel();
      throw new ModelError('llm_rate_limited', '模型服务限流', retryAfterOf(response));
    }
    connected = true;
    if (!response.ok || response.body === null) {
      await response.body?.cancel();
      throw new ModelError('llm_error', `模型服务返回 ${response.status}`);
    }

    // 200 但返回网页或 JSON：多半是地址填错，或中间的网关返回了错误页
    const contentType = response.headers.get('content-type') ?? '';
    if (!/^text\/event-stream\s*(;|$)/i.test(contentType)) {
      await response.body.cancel();
      throw new ModelError('llm_error', `模型服务返回的不是事件流：${contentType || '没有类型'}`);
    }

    const accumulator = new ReplyAccumulator();
    for await (const data of readSseData(response.body)) {
      if (data === '[DONE]') return accumulator.result();
      const text = accumulator.add(parseChunk(data));
      if (accumulator.size > MAX_REPLY_BYTES) {
        throw new ModelError('llm_error', '模型的回复过大');
      }
      if (text !== '') deliverText(request, text);
    }
    // 流正常结束却没有收到 [DONE]：回复可能不完整，不能当作成功
    throw new ModelError('llm_stream_interrupted', '模型的流在 [DONE] 之前结束');
  } catch (error) {
    // 取消优先：原样抛出，由执行器安静地停止
    request.signal.throwIfAborted();
    // 回调里出的错是服务自己的问题（如写库失败），不是模型的问题，原样抛出，由执行器记为 internal_error
    if (error instanceof CallbackFailure) throw error.cause;
    if (timeout.aborted) {
      throw new ModelError('llm_timeout', `模型请求超过 ${llm.timeoutMs} 毫秒`);
    }
    if (error instanceof ModelError) throw error;
    if (error instanceof EventTooLargeError) throw new ModelError('llm_error', error.message);
    // 连上之前出错是模型服务不可用，连上之后出错是流被中途切断
    if (!connected) throw new ModelError('llm_error', `无法连接模型服务：${String(error)}`);
    throw new ModelError('llm_stream_interrupted', `与模型服务的连接中断：${String(error)}`);
  }
}
// endregion 请求模型

/** 包住 onTextDelta 抛出的错误，和网络、模型的错误区分开。 */
class CallbackFailure extends Error {}

function deliverText(request: ChatRequest, text: string): void {
  try {
    request.onTextDelta(text);
  } catch (error) {
    throw new CallbackFailure('onTextDelta 出错', { cause: error });
  }
}

function parseChunk(data: string): Record<string, unknown> {
  let chunk: unknown;
  try {
    chunk = JSON.parse(data);
  } catch {
    throw new ModelError('llm_error', '模型返回的分片不是合法 JSON');
  }
  if (typeof chunk !== 'object' || chunk === null || Array.isArray(chunk)) {
    throw new ModelError('llm_error', '模型返回的分片不是 JSON 对象');
  }
  const { choices, error } = chunk as { choices?: unknown; error?: unknown };
  // 已经开始输出之后才出错时，状态码早就发出去了，错误只能放在流里
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message;
    const reason = typeof message === 'string' ? message : '没有说明';
    throw new ModelError('llm_error', `模型在输出途中报错：${reason}`);
  }
  if (choices !== undefined && choices !== null && !Array.isArray(choices)) {
    throw new ModelError('llm_error', '模型返回的分片里 choices 不是数组');
  }
  return chunk as Record<string, unknown>;
}

function retryAfterOf(response: Response): Record<string, unknown> | undefined {
  const header = response.headers.get('retry-after');
  return header !== null && /^\d+$/.test(header) ? { retry_after: Number(header) } : undefined;
}
