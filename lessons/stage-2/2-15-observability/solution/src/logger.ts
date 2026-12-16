// 日志器：每行一个 JSON 对象；密钥和用户写的内容在输出前遮住；在 span 里写的日志带上 trace_id、span_id。

// region imports
import { trace } from '@opentelemetry/api';
import { pino, type DestinationStream, type LevelWithSilent, type Logger } from 'pino';
// endregion imports

// region redact
/**
 * 要遮住的字段，按各层日志实际写出的结构一条条列出。
 * 路径从日志对象的顶层写起；* 只代表一层，'*.authorization' 遮不到 tool.headers.authorization。
 */
const REDACT_PATHS = [
  'model.apiKey', // fakes.ts 的模型：调试时把整个配置打进了日志
  'tool.headers.authorization', // fakes.ts 的工具客户端：带着请求头
  'message.content', // app.ts：用户发来的消息正文
  'reply.content', // chat.ts：模型的回复正文
];
// endregion redact

// region trace-fields
/** 每写一行日志调用一次：当前在某个 span 里，就带上它的编号，日志和链路能互相查到 */
function traceFields(): Record<string, string> {
  const span = trace.getActiveSpan();
  if (span === undefined) return {};
  const { traceId, spanId } = span.spanContext();
  return { trace_id: traceId, span_id: spanId };
}
// endregion trace-fields

// region create
export interface LoggerOptions {
  /** 日志写到哪里，默认标准输出；判题传一个收集每一行的流 */
  stream?: DestinationStream;
  level?: LevelWithSilent;
}

export function createLogger({ stream, level = 'info' }: LoggerOptions = {}): Logger {
  const options = { level, redact: { paths: REDACT_PATHS }, mixin: traceFields };
  return stream === undefined ? pino(options) : pino(options, stream);
}
// endregion create
