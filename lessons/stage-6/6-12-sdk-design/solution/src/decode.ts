import {
  SdkError,
  type AskResult,
  type Citation,
  type DocumentKey,
  type DocumentVersion,
} from './contracts.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export const documentId = /^[a-z0-9][a-z0-9-]{0,63}$/;

function invalidResponse(): never {
  throw new SdkError('invalid_response', '知识库响应不符合约定。');
}

// #region decode-citation
function readCitation(value: unknown, kbId: string): Citation {
  if (!isRecord(value)) return invalidResponse();
  const { doc_id, version, title, section, start, end, quote } = value;
  if (
    typeof doc_id !== 'string' ||
    !documentId.test(doc_id) ||
    !isOffset(version) ||
    version === 0 ||
    typeof title !== 'string' ||
    typeof section !== 'string' ||
    !isOffset(start) ||
    !isOffset(end) ||
    end <= start ||
    typeof quote !== 'string' ||
    !quote
  )
    return invalidResponse();
  return { kbId, docId: doc_id, version, title, section, start, end, quote };
}
// #endregion decode-citation

// #region decode-ask
export function readAsk(value: unknown, kbId: string): AskResult {
  if (!isRecord(value)) return invalidResponse();
  const { status, answer, reason, citations } = value;
  if (
    status === 'refused' &&
    (reason === 'no_evidence' || reason === 'ambiguous') &&
    answer === null &&
    Array.isArray(citations) &&
    citations.length === 0
  ) {
    return { status, reason };
  }
  if (
    status === 'answered' &&
    typeof answer === 'string' &&
    answer.trim() &&
    reason === null &&
    Array.isArray(citations) &&
    citations.length > 0
  ) {
    return {
      status,
      answer,
      citations: citations.map((item: unknown) => readCitation(item, kbId)),
    };
  }
  return invalidResponse();
}
// #endregion decode-ask

export function readDocument(value: unknown, key: DocumentKey): DocumentVersion {
  if (!isRecord(value)) return invalidResponse();
  const { doc_id, version, title, markdown } = value;
  if (
    doc_id !== key.docId ||
    version !== key.version ||
    typeof title !== 'string' ||
    typeof markdown !== 'string'
  )
    return invalidResponse();
  return { kbId: key.kbId, docId: key.docId, version: key.version, title, markdown };
}
