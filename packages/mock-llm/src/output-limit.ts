import type { Reply } from './scenarios.ts';

export type OutputReply = Extract<Reply, { type: 'text' | 'tool_calls' | 'stream_cut' }>;

/**
 * 按输出长度上限截断回复，截断了的 finishReason 为 length。
 * 模拟服务把一个字符（码点）算作一个 token，和用量里的 completion_tokens 是同一种算法。
 */
export function limitOutput(reply: OutputReply, limit: number | undefined): OutputReply {
  if (limit === undefined || outputLength(reply) <= limit) return reply;
  if (reply.type === 'stream_cut') {
    const { text, chunkSize, intervalMs, chunksBeforeCut } = reply;
    // 还没输出到上限，连接就先断了
    if (chunksBeforeCut * chunkSize <= limit) return reply;
    return { type: 'text', text: take(text, limit), chunkSize, intervalMs, finishReason: 'length' };
  }
  if (reply.type === 'text') {
    return { ...reply, text: take(reply.text, limit), finishReason: 'length' };
  }

  let left = limit;
  const cut = (value: string): string => {
    const kept = take(value, left);
    left -= lengthOf(kept);
    return kept;
  };
  const textPieces = reply.textPieces?.map(cut).filter((piece) => piece !== '');
  const calls: { name?: string; arguments: string }[] = [];
  for (const call of reply.calls) {
    // 工具名不会只剩半截：剩下的额度放不下名字时，这个调用整个不出现
    if (left === 0 || lengthOf(call.name ?? '') > left) break;
    left -= lengthOf(call.name ?? '');
    calls.push({ ...call, arguments: cut(call.arguments) });
  }
  return { ...reply, textPieces, calls, finishReason: 'length' };
}

/** 回复的长度，用作 completion_tokens。 */
export function outputLength(reply: OutputReply): number {
  if (reply.type !== 'tool_calls') return lengthOf(reply.text);
  const pieces = [
    ...(reply.textPieces ?? []),
    ...reply.calls.flatMap((call) => [call.name ?? '', call.arguments]),
  ];
  return pieces.reduce((sum, piece) => sum + lengthOf(piece), 0);
}

function lengthOf(text: string): number {
  return Array.from(text).length;
}

function take(text: string, count: number): string {
  return Array.from(text).slice(0, count).join('');
}
