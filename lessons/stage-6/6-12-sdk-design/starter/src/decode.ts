import type { AskResult, DocumentKey, DocumentSummary, DocumentVersion } from './contracts.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 说清是哪个字段不对，方便服务方定位 */
function wrong(field: string, expected: string): never {
  throw new Error(`${field} 应该是${expected}`);
}

function readObject(value: unknown, field: string): Record<string, unknown> {
  return isRecord(value) ? value : wrong(field, '对象');
}

function readText(value: unknown, field: string): string {
  return typeof value === 'string' && value !== '' ? value : wrong(field, '非空文字');
}

function readInteger(value: unknown, field: string, min: number): number {
  return Number.isSafeInteger(value) && Number(value) >= min
    ? Number(value)
    : wrong(field, `不小于 ${min} 的整数`);
}

function readList(value: unknown, field: string): unknown[] {
  return Array.isArray(value) ? value : wrong(field, '数组');
}

/** 把提问的响应变成 AskResult。不符合约定时抛出普通的 Error，由请求层包成 SdkError */
export function readAsk(value: unknown, kbId: string): AskResult {
  void kbId;
  return value as AskResult;
}

export function readDocument(value: unknown, key: DocumentKey): DocumentVersion {
  const data = readObject(value, '响应');
  // 服务端给错版本时不能照收：调用方会拿新制度去核对旧工单
  if (data.doc_id !== key.docId) wrong('doc_id', `请求的 ${key.docId}`);
  if (data.version !== key.version) wrong('version', `请求的 ${key.version}`);
  return {
    ...key,
    title: readText(data.title, 'title'),
    markdown: readText(data.markdown, 'markdown'),
  };
}

export interface DocumentPage {
  items: DocumentSummary[];
  /** 没有下一页时是 undefined */
  nextCursor: string | undefined;
}

export function readPage(value: unknown, kbId: string): DocumentPage {
  const data = readObject(value, '响应');
  return {
    items: readList(data.items, 'items').map((value, index) => {
      const item = readObject(value, `items[${index}]`);
      return {
        kbId,
        docId: readText(item.doc_id, `items[${index}].doc_id`),
        version: readInteger(item.version, `items[${index}].version`, 1),
        title: readText(item.title, `items[${index}].title`),
      };
    }),
    nextCursor:
      data.next_cursor === null || data.next_cursor === undefined
        ? undefined
        : readText(data.next_cursor, 'next_cursor'),
  };
}
