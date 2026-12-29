import type { ParsedRow } from './types.ts';

/** 把响应正文的字节变成文字 */
export function decodeBody(bytes: ArrayBuffer): string {
  return new TextDecoder().decode(bytes);
}

/** 解析一行：序号|城市名称|职级|金额|生效日期|失效日期|维护人|备注 */
export function parseRow(line: string): ParsedRow {
  const [sourceId = ''] = line.split('|');
  return { ok: false, sourceId, city: null, grade: null, reason: '还没有解析' };
}
