import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';
import { createGzip } from 'node:zlib';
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

// region export
/** 把 NDJSON 格式的消息日志过滤、脱敏、gzip 压缩后写到 sink，返回统计 */
export async function exportMessages(
  source: Readable,
  sink: Writable,
  { filter = () => true, redact = (message) => message, signal }: ExportOptions = {},
): Promise<ExportStats> {
  const stats: ExportStats = { lines: 0, exported: 0, filtered: 0, badLines: [] };
  let lineNumber = 0;

  /** 处理一行，返回要写出的内容（不写出时是空字符串） */
  function handle(line: string): string {
    lineNumber += 1;
    const text = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (text.trim() === '') return '';
    stats.lines += 1;
    let message: ChatMessage;
    try {
      message = parseMessage(text);
    } catch {
      stats.badLines.push(lineNumber);
      return '';
    }
    if (!filter(message)) {
      stats.filtered += 1;
      return '';
    }
    stats.exported += 1;
    return toLine(redact(message));
  }

  // region to-lines
  /** 字节片 → 一行一行 → 要写出的文字。每读进一片，最多交出一片 */
  async function* toOutput(chunks: AsyncIterable<Buffer>): AsyncGenerator<string> {
    // 一个汉字的字节可能被切在两片里，StringDecoder 把没凑齐的字节留到下一片
    const decoder = new StringDecoder('utf8');
    let rest = '';
    for await (const chunk of chunks) {
      const lines = (rest + decoder.write(chunk)).split('\n');
      // 最后一段后面还没有换行，不知道这一行完没完，留到下一片
      rest = lines.pop() ?? '';
      const output = lines.map(handle).join('');
      if (output !== '') yield output;
    }
    rest += decoder.end();
    // 最后一行没有换行符时，它还在 rest 里
    if (rest !== '') {
      const output = handle(rest);
      if (output !== '') yield output;
    }
  }
  // endregion to-lines

  // 任何一段出错或被取消，pipeline 都会销毁全部四段，并以那个错误拒绝
  await pipeline(source, toOutput, createGzip(), sink, { signal });
  return stats;
}
// endregion export
