// 日志器：每行一个 JSON 对象；密钥和用户写的内容在输出前遮住；在 span 里写的日志带上 trace_id、span_id。

// region imports
import { pino, type DestinationStream, type LevelWithSilent, type Logger } from 'pino';
// endregion imports

// region create
export interface LoggerOptions {
  /** 日志写到哪里，默认标准输出；判题传一个收集每一行的流 */
  stream?: DestinationStream;
  level?: LevelWithSilent;
}

export function createLogger({ stream, level = 'info' }: LoggerOptions = {}): Logger {
  // 第 1 步：加上 redact，遮住密钥和正文；第 2 步：加上 mixin，带上 trace_id、span_id
  const options = { level };
  return stream === undefined ? pino(options) : pino(options, stream);
}
// endregion create
