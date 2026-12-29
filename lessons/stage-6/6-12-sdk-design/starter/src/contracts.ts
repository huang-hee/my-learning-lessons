/** 找到一份原文要三样都给：不同的知识库可以有同名文档，同一份文档有多个版本 */
export interface DocumentKey {
  kbId: string;
  docId: string;
  version: number;
}

/** 回答的一条出处，可以直接传给 `document()` 读原文 */
export interface Citation extends DocumentKey {
  title: string;
  section: string;
  /** 引文在原文里的起止位置，按 Unicode 码点数：`Array.from(markdown).slice(start, end)` */
  start: number;
  end: number;
  quote: string;
}

export type RefusalReason = 'no_evidence' | 'ambiguous';

export type AskResult =
  | { status: 'answered'; answer: string; citations: Citation[] }
  | { status: 'refused'; reason: RefusalReason };

export interface DocumentVersion extends DocumentKey {
  title: string;
  markdown: string;
}

/** 目录里的一条，只有最新的版本号，没有正文 */
export interface DocumentSummary extends DocumentKey {
  title: string;
}

export interface SdkOptions {
  /** 服务地址，只取协议、主机和端口，如 `https://kb.example.com` */
  origin: string;
  /**
   * 令牌，或者取令牌的函数。每次发请求前都会调用，过期后换新的由函数负责。
   * 函数自己的时限也由它负责，不受 `timeoutMs` 和 `signal` 限制；
   * 它抛出的错误原样交给调用方
   */
  token: string | (() => string | Promise<string>);
  /** 一次调用最多多少毫秒，重试和等待都算在内，但停不下令牌函数。默认 30 秒 */
  timeoutMs?: number;
  /** 读取失败后最多再试几次，默认 2。提问不自动重试 */
  maxRetries?: number;
  /** 每次请求结束时调用，用来记日志和指标。里面没有令牌，也没有问题和回答的内容 */
  onRequest?: (event: RequestEvent) => void;
}

/** 单次调用的选项 */
export interface CallOptions {
  signal?: AbortSignal;
  /** 覆盖客户端的 `timeoutMs` */
  timeoutMs?: number;
}

export interface RequestEvent {
  method: string;
  path: string;
  /** 第几次尝试，从 1 开始 */
  attempt: number;
  durationMs: number;
  requestId: string;
  /** 这次请求失败时才有 */
  error?: SdkError;
}

export interface KnowledgeClient {
  /** 提问。没有依据时返回 `refused`，不抛错 */
  ask(input: { kbId: string; question: string }, options?: CallOptions): Promise<AskResult>;
  /** 读指定版本的原文 */
  document(key: DocumentKey, options?: CallOptions): Promise<DocumentVersion>;
  /** 逐条列出知识库里的文档。用到时才取下一页，中途 `break` 就不再请求 */
  documents(kbId: string, options?: CallOptions): AsyncIterable<DocumentSummary>;
}

export type SdkErrorCode =
  | 'invalid_input' // 参数不合法，没有发请求
  | 'network' // 连不上，或者中途断开
  | 'timeout' // 超过了时限
  | 'cancelled' // 调用方取消了
  | 'http' // 服务端回了错误状态，看 status 和 serverCode
  | 'invalid_response'; // 服务端说成功，内容却不符合约定

export interface SdkErrorDetails {
  requestId?: string;
  status?: number;
  serverCode?: string;
  retryAfterMs?: number;
  cause?: unknown;
}

export class SdkError extends Error {
  constructor(code: SdkErrorCode, message: string, details: SdkErrorDetails = {}) {
    void [code, details];
    super(message);
  }
}
