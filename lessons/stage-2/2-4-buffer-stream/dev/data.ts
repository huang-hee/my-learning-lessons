// 判题和示例共用的测试数据：不落盘，按需生成任意大小的 NDJSON 消息日志
import { Readable } from 'node:stream';

export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

/** 固定种子的伪随机数：每次生成的数据都一样 */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz 对话导出日志';

export interface Period {
  /** 一段完整的日志，以换行结尾，反复拼接就是任意长的日志 */
  buffer: Buffer;
  lines: number;
  /** 其中 sessionId 为 s-1 的条数 */
  inSession1: number;
  /** 其中的坏行数 */
  bad: number;
}

/**
 * 一段 50 行的日志：10 个会话轮流出现，每条正文约 contentLength 个字符的随机文字（压缩率不高，
 * 免得压缩流吃进很多字节才吐出一点）。withBadLine 时最后一行换成坏行。
 */
export function makePeriod({ contentLength = 900, withBadLine = false } = {}): Period {
  const next = random(42);
  const lines: string[] = [];
  let inSession1 = 0;
  const count = withBadLine ? 49 : 50;
  for (let index = 0; index < count; index += 1) {
    const sessionId = `s-${index % 10}`;
    if (sessionId === 's-1') inSession1 += 1;
    let content = '';
    for (let char = 0; char < contentLength; char += 1) {
      content += LETTERS[Math.floor(next() * LETTERS.length)];
    }
    const message: Message = {
      id: `m-${index}`,
      sessionId,
      role: index % 2 === 0 ? 'user' : 'assistant',
      content,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    };
    lines.push(JSON.stringify(message));
  }
  if (withBadLine) lines.push('{"id": "坏行，JSON 没写完"');
  return {
    buffer: Buffer.from(`${lines.join('\n')}\n`),
    lines: 50,
    inSession1,
    bad: withBadLine ? 1 : 0,
  };
}

/**
 * 把 period 反复拼接成 totalBytes 左右（凑整到整段）的日志，每片 chunkSize 字节，切点落在行中间、汉字中间。
 * onRead 报告到目前为止被读走了多少字节。
 */
export function logSource(
  period: Period,
  periods: number,
  { chunkSize = 65_536 + 7, onRead }: { chunkSize?: number; onRead?: (bytes: number) => void } = {},
): Readable {
  const total = period.buffer.length * periods;
  function* chunks(): Generator<Buffer> {
    let produced = 0;
    while (produced < total) {
      const size = Math.min(chunkSize, total - produced);
      const chunk = Buffer.allocUnsafe(size);
      let filled = 0;
      while (filled < size) {
        const offset = (produced + filled) % period.buffer.length;
        filled += period.buffer.copy(chunk, filled, offset, offset + size - filled);
      }
      produced += size;
      onRead?.(produced);
      yield chunk;
    }
  }
  return Readable.from(chunks(), { objectMode: false });
}

export function periodsFor(megabytes: number, period: Period): number {
  return Math.ceil((megabytes * 1024 * 1024) / period.buffer.length);
}
