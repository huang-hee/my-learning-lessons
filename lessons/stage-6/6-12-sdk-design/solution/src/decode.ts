import type {
  AskResult,
  Citation,
  DocumentKey,
  DocumentSummary,
  DocumentVersion,
} from './contracts.ts';

// #region helpers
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
// #endregion helpers

// #region citation
function readCitation(value: unknown, field: string, kbId: string): Citation {
  const item = readObject(value, field);
  const start = readInteger(item.start, `${field}.start`, 0);
  return {
    kbId,
    docId: readText(item.doc_id, `${field}.doc_id`),
    version: readInteger(item.version, `${field}.version`, 1),
    title: readText(item.title, `${field}.title`),
    section: readText(item.section, `${field}.section`),
    start,
    end: readInteger(item.end, `${field}.end`, start + 1),
    quote: readText(item.quote, `${field}.quote`),
  };
}
// #endregion citation

// #region ask
/** 把提问的响应变成 AskResult。不符合约定时抛出普通的 Error，由请求层包成 SdkError */
export function readAsk(value: unknown, kbId: string): AskResult {
  const data = readObject(value, '响应');
  switch (data.status) {
    case 'refused':
      // 没见过的原因照样是一次正常的拒答；多出来的字段不看
      return { status: 'refused', reason: readText(data.reason, 'reason') };
    case 'answered': {
      const answer = readText(data.answer, 'answer');
      const citations = readList(data.citations, 'citations');
      if (citations.length === 0) wrong('citations', '至少一条引用');
      return {
        status: 'answered',
        answer,
        citations: citations.map((item, index) => readCitation(item, `citations[${index}]`, kbId)),
      };
    }
    default:
      return wrong('status', ' answered 或 refused');
  }
}
// #endregion ask

// #region document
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
// #endregion document

// #region page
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
// #endregion page
