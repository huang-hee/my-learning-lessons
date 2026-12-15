// 目录高亮的纯逻辑，不依赖框架运行时，便于单测
export interface TocHeader {
  id: string;
  text: string;
  depth: number;
}
/** 顶栏高度加一点余量：标题滚过这条线才算进入该小节 */
export const ACTIVE_OFFSET = 96;

/** 纯函数，便于单测：取最后一个滚过参考线的标题；页面已到底时取最后一个标题 */
export function pickActiveId(
  headers: readonly TocHeader[],
  topOf: (id: string) => number | undefined,
  atBottom: boolean,
): string | undefined {
  if (headers.length === 0) return undefined;
  if (atBottom) return headers[headers.length - 1]?.id;
  let current = headers[0]?.id;
  for (const header of headers) {
    const top = topOf(header.id);
    if (top !== undefined && top - ACTIVE_OFFSET <= 0) current = header.id;
  }
  return current;
}
