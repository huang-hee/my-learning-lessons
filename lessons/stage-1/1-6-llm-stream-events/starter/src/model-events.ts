import type { SseEvent } from './sse.ts';

// region model-event
/** 结束原因：常见的四种照搬，其余都归为 other */
export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'other';

/** 界面和 Agent 服务只认这套事件，不直接读任何一家模型接口的分片 */
export type ModelEvent =
  | { type: 'text.delta'; text: string }
  | { type: 'tool_call.started'; index: number; id: string; name: string }
  | { type: 'tool_call.arguments'; index: number; delta: string }
  | {
      type: 'tool_call.completed';
      index: number;
      id: string;
      name: string;
      /** 拼好的参数原文 */
      rawArguments: string;
      /** 解析后的参数；原文不是合法 JSON 时为 undefined */
      arguments: unknown;
    }
  | { type: 'finished'; reason: FinishReason }
  | { type: 'usage'; inputTokens: number; outputTokens: number };
// endregion model-event

// region chunk-types
/** Chat Completions 流式分片里用到的字段。其余字段（obfuscation、system_fingerprint 等）不读 */
interface ChunkToolCall {
  index: number;
  /** 通常只有某个调用的第一片才有 id 和 name，之后的分片没有或为 null */
  id?: string | null;
  function?: { name?: string | null; arguments?: string | null } | null;
}

interface ChunkChoice {
  index: number;
  delta?: { content?: string | null; tool_calls?: ChunkToolCall[] | null } | null;
  finish_reason?: string | null;
}

interface ChatCompletionChunk {
  /** 只带用量的最后一片，choices 是空数组 */
  choices?: ChunkChoice[];
  usage?: { prompt_tokens: number; completion_tokens: number } | null;
}
// endregion chunk-types

// region starter
/**
 * 把 Chat Completions 的流式分片转成统一的模型事件。
 * 起始版本：最直接的写法，只取出文字。按课文「动手写」补全。
 */
export async function* toModelEvents(events: AsyncIterable<SseEvent>): AsyncGenerator<ModelEvent> {
  for await (const { data } of events) {
    if (data === '[DONE]') return;
    const chunk = JSON.parse(data) as ChatCompletionChunk;
    const text = chunk.choices?.[0]?.delta?.content;
    if (text) yield { type: 'text.delta', text };
  }
}
// endregion starter
