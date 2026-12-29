/** 服务用到的外部依赖。判题和演示传进来的是假的，形状和这里一样 */
export interface Document {
  id: string;
  text: string;
}

export interface Connection {
  /** 问上游。signal 取消时以 AbortError 拒绝 */
  query(question: string, signal: AbortSignal): Promise<string>;
  /** 归还连接，每个连接都要归还一次 */
  close(): Promise<void>;
}

export interface LogEntry {
  requestId: string;
  event: string;
  question?: string;
  error?: string;
}

export interface Deps {
  documents: readonly Document[];
  connect(): Promise<Connection>;
  /** 记一条审计。审计库坏了不该影响回答 */
  audit(entry: { requestId: string; question: string }): Promise<void>;
  log(entry: LogEntry): void;
  /** 读一篇原文，一篇有几 MB */
  readDocument(id: string): Promise<Buffer>;
  /** 导出用的行，从数据库游标里一行一行取；不再取时要让它结束，游标才会关 */
  rows(): AsyncIterable<string>;
  /** 服务要关闭时触发，整个进程只有一个 */
  shutdown: AbortSignal;
}
