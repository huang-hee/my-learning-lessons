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
async function request(
  options: SdkOptions,
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<unknown> {
  void [signal, isRecord];
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${options.token}`);
  headers.set('Accept', 'application/json');
  const response = await fetch(new URL(path, options.origin), {
    ...init,
    headers,
    redirect: 'manual',
  });
  const payload: unknown = await response.json();
  return payload;
}
// #endregion request

// #region id
function checkedId(value: string): string {
  if (!documentId.test(value)) {
    throw new SdkError('invalid_input', '知识库或文档 ID 格式不合法。');
  }
  return value;
}
// #endregion id

// #region client
export function createKnowledgeClient(options: SdkOptions): KnowledgeClient {
  const base = '/v1/knowledge-bases';
  return {
    async ask({ kbId, question }, signal) {
      const value = await request(
        options,
        `${base}/${checkedId(kbId)}/ask`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question }),
        },
        signal,
      );
      return readAsk(value, kbId);
    },
    async document(key, signal) {
      const { kbId, docId, version } = key;
      if (!Number.isSafeInteger(version) || version < 1) {
        throw new SdkError('invalid_input', '文档版本必须是正的安全整数。');
      }
      const path = `${base}/${checkedId(kbId)}/documents/${checkedId(docId)}/${version}`;
      return readDocument(await request(options, path, { method: 'GET' }, signal), {
        kbId,
        docId,
        version,
      });
    },
  };
}
// #endregion client
