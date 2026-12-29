import type { Catalog } from './types.ts';

export type Ref =
  { kind: 'lesson'; id: string } | { kind: 'file'; path: string } | { kind: 'link'; url: string };

/** 第 1 步：认出一条依据是哪一种，都不是时返回 null */
export function parseRef(text: string): Ref | null {
  void text;
  return null;
}

/** 第 1 步：核对一条依据，对得上返回 null，对不上返回原因 */
export function checkRef(text: string, catalog: Catalog): string | null {
  void text;
  void catalog;
  return '第 1 步的 checkRef 还没有写';
}
