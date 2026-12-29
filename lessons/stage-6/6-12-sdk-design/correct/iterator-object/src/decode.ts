import type { AskResult, DocumentKey, DocumentSummary, DocumentVersion } from './contracts.ts';

type Rule<T> = (value: unknown, field: string) => T;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  Object.prototype.toString.call(value) === '[object Object]';

function check<T>(ok: boolean, value: unknown, field: string): T {
  if (!ok) throw new TypeError(`字段 ${field} 不对：${JSON.stringify(value)}`);
  return value as T;
}

const text: Rule<string> = (value, field) =>
  check(typeof value === 'string' && value.length > 0, value, field);
const integer =
  (min: number): Rule<number> =>
  (value, field) =>
    check(Number.isInteger(value) && (value as number) >= min, value, field);
const exactly =
  <T>(expected: T): Rule<T> =>
  (value, field) =>
    check(value === expected, value, field);
const list =
  <T>(item: Rule<T>, min = 0): Rule<T[]> =>
  (value, field) => {
    const items = check<unknown[]>(Array.isArray(value) && value.length >= min, value, field);
    return items.map((entry, index) => item(entry, `${field}[${index}]`));
  };

/** 用一张「字段名 → 规则」的表描述对象，多余的字段不看 */
const object =
  <T extends object>(rules: { [K in keyof T]: Rule<T[K]> }): Rule<T> =>
  (value, field) => {
    const source = check<Record<string, unknown>>(isRecord(value), value, field);
    const entries = Object.entries<Rule<unknown>>(rules).map(([name, rule]) => [
      name,
      rule(source[name], `${field}.${name}`),
    ]);
    return Object.fromEntries(entries) as T;
  };

const citation = object({
  doc_id: text,
  title: text,
  version: integer(1),
  section: text,
  start: integer(0),
  end: integer(1),
  quote: text,
});
const answered = object({ answer: text, citations: list(citation, 1) });
const refused = object({ reason: text });

export function readAsk(value: unknown, kbId: string): AskResult {
  const status = isRecord(value) ? value['status'] : undefined;
  if (status === 'refused') return { status, ...refused(value, 'refused') };
  check(status === 'answered', status, 'status');
  const { answer, citations } = answered(value, 'answered');
  return {
    status: 'answered',
    answer,
    citations: citations.map(({ doc_id: docId, ...rest }, index) => {
      check(rest.end > rest.start, rest.end, `citations[${index}].end`);
      return { kbId, docId, ...rest };
    }),
  };
}

export function readDocument(value: unknown, key: DocumentKey): DocumentVersion {
  const { doc_id: docId, ...rest } = object({
    doc_id: exactly(key.docId),
    version: exactly(key.version),
    title: text,
    markdown: text,
  })(value, 'document');
  return { kbId: key.kbId, docId, ...rest };
}

export interface DocumentPage {
  items: DocumentSummary[];
  nextCursor: string | undefined;
}

export function readPage(value: unknown, kbId: string): DocumentPage {
  const page = object({
    items: list(object({ doc_id: text, title: text, version: integer(1) })),
    next_cursor: (cursor, field) => (cursor === null ? undefined : text(cursor, field)),
  })(value, 'page');
  const items = page.items.map(({ doc_id: docId, ...rest }) => ({ kbId, docId, ...rest }));
  return { items, nextCursor: page.next_cursor };
}
