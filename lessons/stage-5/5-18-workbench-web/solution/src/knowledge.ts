import type { AskResult, Citation, DocumentVersion, Knowledge } from './contracts.ts';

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

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function isDocumentKey(
  value: unknown,
): value is Record<string, unknown> & { doc_id: string; title: string; version: number } {
  return (
    isObject(value) &&
    typeof value.doc_id === 'string' &&
    /^[a-z0-9][a-z0-9-]{0,63}$/.test(value.doc_id) &&
    typeof value.title === 'string' &&
    isPosition(value.version) &&
    value.version > 0
  );
}
function isCitation(value: unknown): value is Omit<Citation, 'kbId'> {
  return (
    isObject(value) &&
    isDocumentKey(value) &&
    isPosition(value.start) &&
    isPosition(value.end) &&
    value.end > value.start &&
    typeof value.quote === 'string' &&
    value.quote.length > 0
  );
}
function invalidResponse(): never {
  throw new KnowledgeError('invalid_response', '知识库响应缺少所需字段。');
}

const errors: Record<number, string> = {
  400: '知识库无法处理这份问题。',
  401: '知识库未接受当前教学身份。',
  403: '当前身份的知识库权限不足。',
  404: '找不到指定的知识库或文档版本。',
  413: '请求内容超过知识库限制。',
};

export function createHttpKnowledge(
  send: typeof fetch = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Knowledge {
  async function json(path: string, signal: AbortSignal, init?: RequestInit): Promise<unknown> {
    return within(
      signal,
      async (requestSignal) => {
        let response: Response;
        try {
          response = await send(path, { ...init, signal: requestSignal });
        } catch {
          throw new KnowledgeError('network', '无法连接知识库，请检查 4.20 服务。');
        }
        if (!response.ok) {
          throw new KnowledgeError(
            `http_${response.status}`,
            errors[response.status] ?? `知识库请求失败（HTTP ${response.status}）。`,
          );
        }
        try {
          return (await response.json()) as unknown;
        } catch {
          return invalidResponse();
        }
      },
      timeoutMs,
    );
  }

  return {
    async ask(kbId, question, signal): Promise<AskResult> {
      const payload = await json(`${BASE_PATH}/${encodeURIComponent(kbId)}/ask`, signal, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      if (isObject(payload)) {
        if (
          payload.status === 'refused' &&
          (payload.reason === 'no_evidence' || payload.reason === 'ambiguous')
        ) {
          return { status: 'refused', reason: payload.reason };
        }
        if (
          payload.status === 'answered' &&
          typeof payload.answer === 'string' &&
          payload.answer.trim() &&
          Array.isArray(payload.citations) &&
          payload.citations.length > 0 &&
          payload.citations.every(isCitation)
        ) {
          return {
            status: 'answered',
            answer: payload.answer,
            citations: payload.citations.map((citation) => ({ ...citation, kbId })),
          };
        }
      }
      return invalidResponse();
    },
    async document(citation, signal): Promise<DocumentVersion> {
      const docPath = [citation.kbId, 'documents', citation.doc_id, citation.version]
        .map(encodeURIComponent)
        .join('/');
      const payload = await json(`${BASE_PATH}/${docPath}`, signal);
      if (!isObject(payload) || !isDocumentKey(payload) || typeof payload.markdown !== 'string') {
        return invalidResponse();
      }
      return {
        doc_id: payload.doc_id,
        title: payload.title,
        version: payload.version,
        markdown: payload.markdown,
      };
    },
  };
}

export function verifiedExcerpt(citation: Citation, document: DocumentVersion): string {
  const chars = Array.from(document.markdown);
  const excerpt = chars.slice(citation.start, citation.end).join('');
  if (
    document.doc_id !== citation.doc_id ||
    document.version !== citation.version ||
    !isPosition(citation.start) ||
    !isPosition(citation.end) ||
    citation.start >= citation.end ||
    citation.end > chars.length ||
    excerpt !== citation.quote
  ) {
    throw new KnowledgeError('citation_mismatch', '该版本的文档或引用区间与证据不一致。');
  }
  return excerpt;
}
