import {
  SdkError,
  type DocumentSummary,
  type KnowledgeClient,
  type SdkOptions,
} from './contracts.ts';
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

export function createKnowledgeClient(options: SdkOptions): KnowledgeClient {
  const send = createTransport(options);
  const base = (kbId: string) => `/v1/knowledge-bases/${checkedId(kbId, 'kbId')}`;

  return {
    async ask({ kbId, question }, callOptions) {
      const path = `${base(kbId)}/ask`;
      const decode = (payload: unknown) => readAsk(payload, kbId);
      return send({ method: 'POST', path, body: { question }, decode }, callOptions);
    },

    async document({ kbId, docId, version }, callOptions) {
      const key = { kbId, docId, version };
      const file = `${checkedId(docId, 'docId')}/${checkedVersion(version)}`;
      const path = `${base(kbId)}/documents/${file}`;
      const decode = (payload: unknown) => readDocument(payload, key);
      return send({ method: 'GET', path, decode }, callOptions);
    },

    documents: (kbId, callOptions) => ({
      // 不用生成器，自己实现 next()：缓冲里还有就给，没有了再取下一页
      [Symbol.asyncIterator]() {
        const buffer: DocumentSummary[] = [];
        let cursor: string | undefined;
        let finished = false;
        return {
          async next(): Promise<IteratorResult<DocumentSummary>> {
            while (buffer.length === 0 && !finished) {
              const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
              const page = await send(
                {
                  method: 'GET',
                  path: `${base(kbId)}/documents${query}`,
                  decode: (payload) => readPage(payload, kbId),
                },
                callOptions,
              );
              buffer.push(...page.items);
              cursor = page.nextCursor;
              finished = cursor === undefined;
            }
            const value = buffer.shift();
            return value ? { value, done: false } : { value: undefined, done: true };
          },
        };
      },
    }),
  };
}
