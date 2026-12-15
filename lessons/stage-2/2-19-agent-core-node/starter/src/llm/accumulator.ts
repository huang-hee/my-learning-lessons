export interface ModelToolCall {
  /** 模型给的 id，回传工具结果时要原样带上。 */
  id: string;
  name: string;
  /** 参数原文，拼接完整后才能解析。 */
  arguments: string;
}

export interface ModelReply {
  content: string;
  toolCalls: ModelToolCall[];
}

// region 拼接分片
/**
 * 把一个个流式分片拼成完整的回复。
 * 工具调用按 index 拼接：id 和 name 只保证出现在第一片，参数可能被切成任意多片，
 * 所以不能按 id 找调用，也不能假设每片都带 name。
 */
export class ReplyAccumulator {
  private content = '';
  private readonly toolCalls = new Map<number, ModelToolCall>();

  /** 处理一个分片，返回其中新增的文字（没有文字时为空字符串）。 */
  add(chunk: unknown): string {
    // choices 为空的分片（如最后的用量分片）不是错误，直接跳过
    const delta = firstDelta(chunk);
    if (delta === undefined) return '';

    for (const part of arrayOf(delta.tool_calls)) {
      if (!isRecord(part) || typeof part.index !== 'number') continue;
      const call = this.toolCalls.get(part.index) ?? { id: '', name: '', arguments: '' };
      const fn = isRecord(part.function) ? part.function : {};
      if (typeof part.id === 'string' && part.id !== '') call.id = part.id;
      if (typeof fn.name === 'string' && fn.name !== '') call.name = fn.name;
      if (typeof fn.arguments === 'string') call.arguments += fn.arguments;
      this.toolCalls.set(part.index, call);
    }

    const text = typeof delta.content === 'string' ? delta.content : '';
    this.content += text;
    return text;
  }

  result(): ModelReply {
    const toolCalls = [...this.toolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call]) => call);
    return { content: this.content, toolCalls };
  }
}
// endregion 拼接分片

function firstDelta(chunk: unknown): Record<string, unknown> | undefined {
  if (!isRecord(chunk)) return undefined;
  const [choice] = arrayOf(chunk.choices);
  return isRecord(choice) && isRecord(choice.delta) ? choice.delta : undefined;
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
