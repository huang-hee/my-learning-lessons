import type { Citation, DocumentVersion, Knowledge } from './contracts.ts';

export const BASE_PATH = '/v1/knowledge-bases';
export const REQUEST_TIMEOUT_MS = 6000;

export class KnowledgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'KnowledgeError';
    this.code = code;
  }
}

export async function within<T>(
  signal: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const request = new AbortController();
  const cancel = () => request.abort(signal.reason);
  const timer = setTimeout(
    () => request.abort(new KnowledgeError('timeout', '知识库响应超时，请重试。')),
    timeoutMs,
  );
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    request.signal.throwIfAborted();
    const result = await work(request.signal);
    request.signal.throwIfAborted();
    return result;
  } catch (error) {
    request.signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

// 补全响应校验、URL 构造和请求错误处理。
export function createHttpKnowledge(
  send: typeof fetch = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Knowledge {
  void send;
  void timeoutMs;
  const todo = () => Promise.reject(new KnowledgeError('unfinished', '请先实现真实知识库请求。'));
  return { ask: todo, document: todo };
}

export function verifiedExcerpt(citation: Citation, document: DocumentVersion): string {
  void citation;
  void document;
  // 用库、文档身份与版本固定原文，再按码点验证摘录。
  throw new KnowledgeError('unfinished', '请先实现出处核验。');
}
