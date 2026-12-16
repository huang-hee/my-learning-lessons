// 日志：每行一个 JSON 对象（2.15 讲过）。握手地址带着票据，不要把 req.url 原样写进日志。
import { pino, type Logger } from 'pino';

export type { Logger };

export function createLogger(): Logger {
  return pino({ level: process.env['LOG_LEVEL'] ?? 'info' });
}
