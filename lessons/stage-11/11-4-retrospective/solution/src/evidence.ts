import type { Catalog } from './types.ts';

export type Ref =
  { kind: 'lesson'; id: string } | { kind: 'file'; path: string } | { kind: 'link'; url: string };

// region parse
/** 认出一条依据是哪一种，都不是时返回 null */
export function parseRef(text: string): Ref | null {
  if (/^(?:\d+|R)\.\d+$/.test(text)) return { kind: 'lesson', id: text };
  if (text.startsWith('https://') && URL.canParse(text)) return { kind: 'link', url: text };
  if (isRepoPath(text)) return { kind: 'file', path: text };
  return null;
}

/** 从仓库根目录写起的相对路径，换一台电脑也能找到 */
function isRepoPath(text: string): boolean {
  if (text.includes(':') || !/\/|\.[a-z]\w*$/i.test(text)) return false;
  // 每一段都不能是空的、「.」或「..」，以「.」开头的只能是 .github 这样的名字
  return text.split('/').every((part) => /^(?:[^\s.]|\.\w)/.test(part));
}
// endregion parse

// region check
/** 核对一条依据，对得上返回 null，对不上返回原因 */
export function checkRef(text: string, catalog: Catalog): string | null {
  const ref = parseRef(text);
  if (ref === null) return `「${text}」不是课程编号、仓库里的文件或 https 链接`;
  if (ref.kind === 'lesson' && !catalog.hasLesson(ref.id)) return `课程总表里没有 ${ref.id}`;
  if (ref.kind === 'file' && !catalog.hasFile(ref.path)) return `仓库里没有 ${ref.path}`;
  return null;
}
// endregion check
