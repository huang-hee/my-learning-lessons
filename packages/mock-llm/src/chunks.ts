import { outputLength, type OutputReply } from './output-limit.ts';
import type { ParsedRequest } from './request.ts';
import { mockToolCallId, type PlannedToolCall } from './scenarios.ts';

/** 固定的创建时间：真实服务每次不同，这里固定下来保证重复请求结果相同。 */
export const CREATED = 1_700_000_000;

/** 默认情况下工具参数每片的字符数。 */
const ARGUMENT_CHUNK_SIZE = 8;
/** vendor-quirks 场景把参数至少切成的片数。 */
const QUIRK_ARGUMENT_PIECES = 3;

export type Chunk = Record<string, unknown>;

export interface StreamPlan {
  chunks: Chunk[];
  intervalMs: number;
  /** 为 true 时发完 chunks 直接断开连接，不发 [DONE]。 */
  cut: boolean;
}

export function completionId(request: ParsedRequest): string {
  return `chatcmpl-mock-${request.scenario.name}-${request.context.step}`;
}

export function toolCallId(request: ParsedRequest, index: number): string {
  return mockToolCallId(request.context.step, index);
}

export function buildStreamPlan(request: ParsedRequest, reply: OutputReply): StreamPlan {
  const deltas: { delta: Record<string, unknown>; finishReason: string | null }[] = [];

  if (reply.type === 'tool_calls') {
    deltas.push({ delta: { role: 'assistant', content: null }, finishReason: null });
    for (const piece of reply.textPieces ?? [])
      deltas.push({ delta: { content: piece }, finishReason: null });
    reply.calls.forEach((call, index) => {
      const pieces = request.scenario.vendorQuirks
        ? quirkToolCallDeltas(request, call, index)
        : toolCallDeltas(request, call, index);
      for (const toolCall of pieces)
        deltas.push({ delta: { tool_calls: [toolCall] }, finishReason: null });
    });
    deltas.push({ delta: {}, finishReason: reply.finishReason ?? 'tool_calls' });
  } else {
    const refused = reply.type === 'text' && reply.refusal === true;
    const opening = refused ? { content: null, refusal: '' } : { content: '' };
    deltas.push({ delta: { role: 'assistant', ...opening }, finishReason: null });
    const pieces = splitText(reply.text, reply.chunkSize);
    const sent = reply.type === 'stream_cut' ? pieces.slice(0, reply.chunksBeforeCut) : pieces;
    for (const piece of sent) {
      deltas.push({ delta: refused ? { refusal: piece } : { content: piece }, finishReason: null });
    }
    if (reply.type === 'text') {
      deltas.push({ delta: {}, finishReason: reply.finishReason ?? 'stop' });
    }
  }

  const chunks = deltas.map(({ delta, finishReason }) =>
    baseChunk(request, [{ index: 0, delta, logprobs: null, finish_reason: finishReason }]),
  );

  const cut = reply.type === 'stream_cut';
  // vendor-quirks 无论是否要求都发用量分片：调用方必须能容忍 choices 为空的分片，这个场景保证测得到
  if ((request.includeUsage || request.scenario.vendorQuirks === true) && !cut) {
    chunks.push({ ...baseChunk(request, []), usage: usageOf(request, reply) });
  }
  if (request.scenario.vendorQuirks) addQuirks(chunks, request.includeUsage);

  return { chunks, intervalMs: reply.intervalMs, cut };
}

export function buildCompletion(
  request: ParsedRequest,
  reply: Exclude<OutputReply, { type: 'stream_cut' }>,
): Chunk {
  const message =
    reply.type === 'text'
      ? {
          role: 'assistant',
          content: reply.refusal ? null : reply.text,
          refusal: reply.refusal ? reply.text : null,
        }
      : {
          role: 'assistant',
          content: reply.textPieces?.join('') ?? null,
          refusal: null,
          // 输出长度上限小到一个调用都放不下时，不带 tool_calls
          ...(reply.calls.length > 0 && {
            tool_calls: reply.calls.map((call, index) => ({
              id: toolCallId(request, index),
              type: 'function',
              function: { name: call.name, arguments: call.arguments },
            })),
          }),
        };
  return {
    id: completionId(request),
    object: 'chat.completion',
    created: CREATED,
    model: request.model,
    choices: [
      {
        index: 0,
        message,
        logprobs: null,
        finish_reason: reply.finishReason ?? (reply.type === 'text' ? 'stop' : 'tool_calls'),
      },
    ],
    usage: usageOf(request, reply),
  };
}

/** 第一片带 id、type、工具名（如果有）和空参数，之后每片只带 index 和一段参数。 */
function toolCallDeltas(request: ParsedRequest, call: PlannedToolCall, index: number): Chunk[] {
  const head = {
    index,
    id: toolCallId(request, index),
    type: 'function',
    function: { name: call.name, arguments: '' },
  };
  const rest = splitText(call.arguments, ARGUMENT_CHUNK_SIZE).map((piece) => ({
    index,
    function: { arguments: piece },
  }));
  return [head, ...rest];
}

/** 真实服务常见的切法：第一片就带上一段参数，后面的分片连 type 都没有。 */
function quirkToolCallDeltas(
  request: ParsedRequest,
  call: PlannedToolCall,
  index: number,
): Chunk[] {
  const size = Math.ceil(Array.from(call.arguments).length / QUIRK_ARGUMENT_PIECES);
  const [first = '', ...rest] = splitText(call.arguments, Math.max(size, 1));
  return [
    {
      index,
      id: toolCallId(request, index),
      type: 'function',
      function: { name: call.name, arguments: first },
    },
    ...rest.map((piece) => ({ index, function: { arguments: piece } })),
  ];
}

function addQuirks(chunks: Chunk[], includeUsage: boolean): void {
  chunks.forEach((chunk, index) => {
    chunk.system_fingerprint = 'fp_mock';
    chunk.service_tier = 'default';
    // 真实服务用随机字符串填充长度来防侧信道，这里用固定内容
    chunk.obfuscation = 'x'.repeat(4 + (index % 5));
    if (includeUsage && !('usage' in chunk)) chunk.usage = null;
  });
}

function baseChunk(request: ParsedRequest, choices: unknown[]): Chunk {
  return {
    id: completionId(request),
    object: 'chat.completion.chunk',
    created: CREATED,
    model: request.model,
    choices,
  };
}

function usageOf(request: ParsedRequest, reply: OutputReply): Chunk {
  const completion = outputLength(reply);
  return {
    prompt_tokens: request.promptCharacters,
    completion_tokens: completion,
    total_tokens: request.promptCharacters + completion,
  };
}

/** 按字符（码点）切分，避免把一个汉字或表情切成两半。 */
export function splitText(text: string, size: number): string[] {
  const characters = Array.from(text);
  const pieces: string[] = [];
  for (let start = 0; start < characters.length; start += size) {
    pieces.push(characters.slice(start, start + size).join(''));
  }
  return pieces;
}
