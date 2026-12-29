import type { KnowledgeClient, SdkOptions } from './contracts.ts';
import { createTransport } from './transport.ts';

// 只有这里列出的才是公开的，别的文件可以随时改
export { SdkError } from './contracts.ts';
export type {
  AskResult,
  CallOptions,
  Citation,
  DocumentKey,
  DocumentSummary,
  DocumentVersion,
  KnowledgeClient,
  RefusalReason,
  RequestEvent,
  SdkErrorCode,
  SdkErrorDetails,
  SdkOptions,
} from './contracts.ts';

export function createKnowledgeClient(options: SdkOptions): KnowledgeClient {
  const send = createTransport(options);
  void send;

  return {
    ask: () => Promise.reject(new Error('还没有写 ask')),
    document: () => Promise.reject(new Error('还没有写 document')),
    documents: () => {
      throw new Error('还没有写 documents');
    },
  };
}
