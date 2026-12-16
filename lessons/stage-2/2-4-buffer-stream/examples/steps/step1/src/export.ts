import type { Readable, Writable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { parseMessage, toLine, type ChatMessage } from './messages.ts';

export interface ExportOptions {
  /** 返回 false 的消息不导出 */
  filter?: (message: ChatMessage) => boolean;
  /** 导出前改写消息，比如把手机号换成星号 */
  redact?: (message: ChatMessage) => ChatMessage;
  /** 取消导出 */
  signal?: AbortSignal;
}

export interface ExportStats {
  /** 读到的非空行数 */
  lines: number;
  /** 写出的消息条数 */
  exported: number;
  /** 被 filter 排除的条数 */
  filtered: number;
  /** 解析失败的行号，从 1 开始，空行也算一行 */
  badLines: number[];
}

// region starter
/**
 * 起始版本：先把整个源读进内存，再一次性处理、压缩、写出。
 * 小文件没问题；日志一大，内存跟着涨；一行写坏了，整个导出失败；出错和取消时也不管源和目标。
 */
export async function exportMessages(
  source: Readable,
  sink: Writable,
  { filter = () => true, redact = (message) => message }: ExportOptions = {},
): Promise<ExportStats> {
  const chunks: Buffer[] = [];
  for await (const chunk of source) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');

  const stats: ExportStats = { lines: 0, exported: 0, filtered: 0, badLines: [] };
  let output = '';
  let lineNumber = 0;
  for (const line of text.split('\n')) {
    lineNumber += 1;
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (trimmed.trim() === '') continue;
    stats.lines += 1;
    let message: ChatMessage;
    try {
      message = parseMessage(trimmed);
    } catch {
      // 坏行：记下行号，跳过，接着处理后面的
      stats.badLines.push(lineNumber);
      continue;
    }
    if (!filter(message)) {
      stats.filtered += 1;
      continue;
    }
    stats.exported += 1;
    output += toLine(redact(message));
  }

  const compressed = gzipSync(output);
  await new Promise<void>((resolve, reject) => {
    sink.on('error', reject);
    sink.end(compressed, resolve);
  });
  return stats;
}
// endregion starter
