// 出自 2.7 分层与依赖注入（lessons/stage-2/2-7-layering-di/solution/src/cursor.ts），原样带过来。
// 列表翻页用的游标：上一页最后一条的 { updatedAt, id }，编码成不透明的字符串交给客户端。
// 编码是 {"u":"<updatedAt>","i":"<id>"} 这段 JSON 的 base64url，后面的课原样沿用。

// region cursor
export interface CursorPosition {
  updatedAt: string;
  id: string;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify({ u: position.updatedAt, i: position.id })).toString(
    'base64url',
  );
}

/** 格式不对时返回 null，由调用方决定怎么报错 */
export function decodeCursor(cursor: string): CursorPosition | null {
  // Buffer.from 遇到不认识的字符会跳过而不是报错，先自己检查一遍
  if (!BASE64URL.test(cursor)) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { u, i } = value as { u?: unknown; i?: unknown };
  if (typeof u !== 'string' || !ISO_UTC.test(u) || typeof i !== 'string' || i === '') return null;
  return { updatedAt: u, id: i };
}
// endregion cursor
