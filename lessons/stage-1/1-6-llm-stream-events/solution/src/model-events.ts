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

// region tool-call-state
/** 正在拼接的工具调用，按 index 存放 */
interface ToolCallState {
  id: string;
  name: string;
  rawArguments: string;
}
// endregion tool-call-state

// region to-model-events
/**
 * 把 Chat Completions 的流式分片（已经由 readEvents 解析成 SSE 事件）转成统一的模型事件。
 * 只有收到 [DONE] 才算正常结束；事件流在那之前就结束了，说明回复不完整，抛出错误。
 */
export async function* toModelEvents(events: AsyncIterable<SseEvent>): AsyncGenerator<ModelEvent> {
  const calls = new Map<number, ToolCallState>();
  for await (const { data } of events) {
    if (data === '[DONE]') {
      // 正常情况下工具调用已经在 finish_reason 那一片结束了，这里兜底
      yield* completeCalls(calls);
      return;
    }
    yield* fromChunk(JSON.parse(data) as ChatCompletionChunk, calls);
  }
  throw new Error('模型的流在 [DONE] 之前就结束了，回复不完整');
}
// endregion to-model-events

// region from-chunk
function* fromChunk(
  chunk: ChatCompletionChunk,
  calls: Map<number, ToolCallState>,
): Generator<ModelEvent> {
  // 只请求一个回复（n = 1）时只有 index 为 0 的 choice；用量那一片 choices 为空
  const choice = chunk.choices?.find((item) => item.index === 0);
  const delta = choice?.delta;
  if (typeof delta?.content === 'string' && delta.content !== '') {
    yield { type: 'text.delta', text: delta.content };
  }
  for (const part of delta?.tool_calls ?? []) yield* fromToolCall(part, calls);
  if (typeof choice?.finish_reason === 'string') {
    yield* completeCalls(calls);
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

// region from-tool-call
function* fromToolCall(
  part: ChunkToolCall,
  calls: Map<number, ToolCallState>,
): Generator<ModelEvent> {
  let call = calls.get(part.index);
  if (call === undefined) {
    // 第一次见到这个 index：id 和 name 只在这一片
    call = { id: part.id ?? '', name: part.function?.name ?? '', rawArguments: '' };
    calls.set(part.index, call);
    yield { type: 'tool_call.started', index: part.index, id: call.id, name: call.name };
  }
  const piece = part.function?.arguments ?? '';
  if (piece !== '') {
    call.rawArguments += piece;
    yield { type: 'tool_call.arguments', index: part.index, delta: piece };
  }
}
// endregion from-tool-call

// region complete-calls
/** 按 index 顺序结束所有还在拼接的工具调用 */
function* completeCalls(calls: Map<number, ToolCallState>): Generator<ModelEvent> {
  const ordered = [...calls].sort(([a], [b]) => a - b);
  calls.clear();
  for (const [index, { id, name, rawArguments }] of ordered) {
    yield {
      type: 'tool_call.completed',
      index,
      id,
      name,
      rawArguments,
      arguments: parseArguments(rawArguments),
    };
  }
}

/** 模型给的参数不一定是合法 JSON：解析失败不抛错，交给调用方决定怎么办 */
function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}
// endregion complete-calls
