// #region imports
import { SdkError, type KnowledgeClient, type SdkOptions } from './contracts.ts';
import { readAsk, readDocument, readPage } from './decode.ts';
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
// #endregion imports

// #region checks
/** 和 4.20 的规则一致。`..` 和斜杠过不来，拼进路径不会跑到别的接口 */
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function checkedId(value: string, name: string): string {
  if (!ID.test(value)) throw new SdkError('invalid_input', `${name} 不合法：${value}`);
  return value;
}

function checkedVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new SdkError('invalid_input', `version 要是正整数：${value}`);
  }
  return value;
}
// #endregion checks

export function createKnowledgeClient(options: SdkOptions): KnowledgeClient {
  const send = createTransport(options);
  const base = (kbId: string) => `/v1/knowledge-bases/${checkedId(kbId, 'kbId')}`;

  return {
    // #region ask
    async ask({ kbId, question }, callOptions) {
      const path = `${base(kbId)}/ask`;
      const decode = (payload: unknown) => readAsk(payload, kbId);
      return send({ method: 'POST', path, body: { question }, decode }, callOptions);
    },
    // #endregion ask

    // #region document
    async document({ kbId, docId, version }, callOptions) {
      const key = { kbId, docId, version };
      const file = `${checkedId(docId, 'docId')}/${checkedVersion(version)}`;
      const path = `${base(kbId)}/documents/${file}`;
      const decode = (payload: unknown) => readDocument(payload, key);
      return send({ method: 'GET', path, decode }, callOptions);
    },
    // #endregion document

    // #region documents
    async *documents(kbId, callOptions) {
      let cursor: string | undefined;
      do {
        const query = cursor === undefined ? '' : `?${new URLSearchParams({ cursor }).toString()}`;
        const page = await send(
          {
            method: 'GET',
            path: `${base(kbId)}/documents${query}`,
            decode: (payload) => readPage(payload, kbId),
          },
          callOptions,
        );
        yield* page.items;
        cursor = page.nextCursor;
      } while (cursor !== undefined);
    },
    // #endregion documents
  };
}
