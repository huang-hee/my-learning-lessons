import type { Piece } from './types.ts';

/** 把网页内容切成一段段。链接、行首的记号、代码块有自己的 kind，其余都是文字 */
export function htmlToPieces(html: string, plain: string): Piece[] {
  void html;
  // 第三步：用 DOMParser 解析，按白名单取出结构
  return [{ text: plain }];
}
