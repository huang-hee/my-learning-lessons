// 换一家模型接口，只换适配层：把 Anthropic Messages 的流式事件转成同一套 ModelEvent。
// 事件的种类和字段按官方文档 https://platform.claude.com/docs/en/build-with-claude/streaming ，
// 下面这段流的内容是自拟的，不需要密钥。在课程目录 lessons/stage-1/1-6-llm-stream-events 下运行：
// node examples/anthropic.ts
import type { FinishReason, ModelEvent } from '../solution/src/model-events.ts';
import { readEvents, type SseEvent } from '../solution/src/sse.ts';

// region sample
const sample = `event: message_start
data: {"type":"message_start","message":{"id":"msg_example","role":"assistant","content":[],"stop_reason":null,"usage":{"input_tokens":25,"output_tokens":1}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: ping
data: {"type":"ping"}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"我来算一下"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_example","name":"calculator","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"expression\\":"}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":" \\"1+2\\"}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":40}}

event: message_stop
data: {"type":"message_stop"}

`;
// endregion sample

// region event-types
/** 文档里的事件类型，只列出用到的字段 */
type AnthropicEvent =
  | { type: 'message_start'; message: { usage?: { input_tokens?: number } } }
  | {
      type: 'content_block_start';
      index: number;
      content_block: { type: string; id?: string; name?: string };
    }
  | {
      type: 'content_block_delta';
      index: number;
      delta: { type: string; text?: string; partial_json?: string };
    }
  | { type: 'content_block_stop'; index: number }
  | {
      type: 'message_delta';
      delta: { stop_reason: string | null };
      usage?: { input_tokens?: number | null; output_tokens?: number };
    }
  | { type: 'message_stop' }
  | { type: 'error'; error: { type: string; message: string } }
  | { type: 'ping' };

const STOP_REASONS: Record<string, FinishReason> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  tool_use: 'tool_calls',
};
// endregion event-types

// region adapter
/** Anthropic 的流以 message_stop 结束，没有 [DONE]；message_delta 里的用量是累计值 */
async function* fromAnthropic(events: AsyncIterable<SseEvent>): AsyncGenerator<ModelEvent> {
  const tools = new Map<number, { id: string; name: string; raw: string }>();
  let inputTokens = 0;
  let outputTokens = 0;
  for await (const { data } of events) {
    const event = JSON.parse(data) as AnthropicEvent;
    if (event.type === 'message_start') {
      inputTokens = event.message.usage?.input_tokens ?? 0;
    } else if (event.type === 'message_delta') {
      // 用量是累计值；用到服务端工具时，这里的 input_tokens 比 message_start 里的更全
      inputTokens = event.usage?.input_tokens ?? inputTokens;
      outputTokens = event.usage?.output_tokens ?? outputTokens;
      const reason = event.delta.stop_reason;
      if (reason !== null) yield { type: 'finished', reason: STOP_REASONS[reason] ?? 'other' };
    } else if (event.type === 'message_stop') {
      yield { type: 'usage', inputTokens, outputTokens };
      return;
    } else if (event.type === 'error') {
      throw new Error(`模型服务在流中返回错误：${event.error.type}`);
    } else {
      // 内容块事件交给下面的函数；ping 和以后新增的事件类型都忽略
      yield* fromBlock(event, tools);
    }
  }
  throw new Error('模型的流在 message_stop 之前就结束了，回复不完整');
}
// endregion adapter

// region from-block
function* fromBlock(
  event: AnthropicEvent,
  tools: Map<number, { id: string; name: string; raw: string }>,
): Generator<ModelEvent> {
  if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
    const { id = '', name = '' } = event.content_block;
    tools.set(event.index, { id, name, raw: '' });
    yield { type: 'tool_call.started', index: event.index, id, name };
  } else if (event.type === 'content_block_delta') {
    const { text, partial_json: piece } = event.delta;
    if (event.delta.type === 'text_delta' && text) yield { type: 'text.delta', text };
    const tool = tools.get(event.index);
    if (event.delta.type === 'input_json_delta' && piece && tool) {
      tool.raw += piece;
      yield { type: 'tool_call.arguments', index: event.index, delta: piece };
    }
  } else if (event.type === 'content_block_stop') {
    // 工具调用的参数在这个块结束时才完整
    const tool = tools.get(event.index);
    if (tool === undefined) return;
    tools.delete(event.index);
    const { id, name, raw: rawArguments } = tool;
    yield {
      type: 'tool_call.completed',
      index: event.index,
      id,
      name,
      rawArguments,
      arguments: parse(rawArguments),
    };
  }
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}
// endregion from-block

// region run
const body = new Blob([sample]).stream();
for await (const event of fromAnthropic(readEvents(body))) console.log(JSON.stringify(event));
// endregion run
