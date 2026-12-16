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

// region to-model-events
/**
 * 把 Chat Completions 的流式分片（已经由 readEvents 解析成 SSE 事件）转成统一的模型事件。
 * 只有收到 [DONE] 才算正常结束；事件流在那之前就结束了，说明回复不完整，抛出错误。
 */
export async function* toModelEvents(events: AsyncIterable<SseEvent>): AsyncGenerator<ModelEvent> {
  for await (const { data } of events) {
    if (data === '[DONE]') return;
    yield* fromChunk(JSON.parse(data) as ChatCompletionChunk);
  }
  throw new Error('模型的流在 [DONE] 之前就结束了，回复不完整');
}
// endregion to-model-events

// region from-chunk
function* fromChunk(chunk: ChatCompletionChunk): Generator<ModelEvent> {
  // 只请求一个回复（n = 1）时只有 index 为 0 的 choice；用量那一片 choices 为空
  const choice = chunk.choices?.find((item) => item.index === 0);
  const delta = choice?.delta;
  if (typeof delta?.content === 'string' && delta.content !== '') {
    yield { type: 'text.delta', text: delta.content };
  }
  if (typeof choice?.finish_reason === 'string') {
    yield { type: 'finished', reason: toFinishReason(choice.finish_reason) };
  }
  if (chunk.usage) {
    const { prompt_tokens: inputTokens, completion_tokens: outputTokens } = chunk.usage;
    yield { type: 'usage', inputTokens, outputTokens };
  }
}
// endregion from-chunk

// region finish-reason
const KNOWN_REASONS: readonly FinishReason[] = ['stop', 'length', 'tool_calls', 'content_filter'];

/** 新出现的取值（或已经废弃的 function_call）都归为 other，界面不用跟着每家的变化改 */
function toFinishReason(raw: string): FinishReason {
  return KNOWN_REASONS.find((reason) => reason === raw) ?? 'other';
}
// endregion finish-reason
