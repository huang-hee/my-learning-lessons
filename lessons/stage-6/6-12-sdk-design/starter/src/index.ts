// #region imports
import { SdkError, type KnowledgeClient, type SdkOptions } from './contracts.ts';
import { documentId, isRecord, readAsk, readDocument } from './decode.ts';

export { SdkError } from './contracts.ts';
export type {
  AskResult,
  Citation,
  DocumentKey,
  DocumentVersion,
  KnowledgeClient,
  SdkErrorCode,
  SdkOptions,
} from './contracts.ts';
// #endregion imports

// #region request
function request(
  options: SdkOptions,
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<unknown> {
  void [options, path, init, signal, isRecord];
  return Promise.resolve(null);
}
// #endregion request

// #region id
function checkedId(value: string): string {
  void [value, documentId];
  return '';
}
// #endregion id

// #region client
export function createKnowledgeClient(options: SdkOptions): KnowledgeClient {
  void [options, request, checkedId, readAsk, readDocument, SdkError];
  const incomplete = () => Promise.reject(new Error('请完成 SDK 请求方法。'));
  return { ask: incomplete, document: incomplete };
}
// #endregion client
