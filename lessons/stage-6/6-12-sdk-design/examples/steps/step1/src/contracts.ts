// #region contract
export interface SdkOptions {
  origin: string;
  token: string;
}

export interface DocumentKey {
  kbId: string;
  docId: string;
  version: number;
}

export interface Citation extends DocumentKey {
  title: string;
  section: string;
  start: number;
  end: number;
  quote: string;
}

export type AskResult =
  | { status: 'answered'; answer: string; citations: Citation[] }
  | { status: 'refused'; reason: 'no_evidence' | 'ambiguous' };

export interface DocumentVersion extends DocumentKey {
  title: string;
  markdown: string;
}

export interface KnowledgeClient {
  ask(input: { kbId: string; question: string }, signal?: AbortSignal): Promise<AskResult>;
  document(key: DocumentKey, signal?: AbortSignal): Promise<DocumentVersion>;
}
// #endregion contract

// #region error
export type SdkErrorCode = 'invalid_input' | 'http' | 'network' | 'invalid_response' | 'cancelled';

export class SdkError extends Error {
  readonly code: SdkErrorCode;
  readonly status?: number;
  readonly serverCode?: string;

  constructor(
    code: SdkErrorCode,
    message: string,
    details?: { status: number; serverCode?: string },
  ) {
    super(message);
    this.name = 'SdkError';
    this.code = code;
    this.status = details?.status;
    this.serverCode = details?.serverCode;
  }
}
// #endregion error
