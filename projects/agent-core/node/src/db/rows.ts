import type { SQLOutputValue } from 'node:sqlite';

/**
 * 数据库读出的每个字段都是 null | number | bigint | string | Uint8Array，
 * 逐字段按期望的类型取出，类型不对时立即报错，而不是把错误的值带到后面。
 */
export type Row = Record<string, SQLOutputValue>;

export function text(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new TypeError(`字段 ${column} 应为字符串`);
  return value;
}

export function nullableText(row: Row, column: string): string | null {
  const value = row[column];
  return value === null || value === undefined ? null : text(row, column);
}

export function integer(row: Row, column: string): number {
  const value = row[column];
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  throw new TypeError(`字段 ${column} 应为整数`);
}
