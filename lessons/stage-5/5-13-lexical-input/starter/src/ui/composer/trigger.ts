import { $getSelection, $isRangeSelection, $isTextNode } from 'lexical';
import type { Trigger } from './types.ts';

export function sameTrigger(left: Trigger | null, right: Trigger | null): boolean {
  return (
    left?.key === right?.key &&
    left?.start === right?.start &&
    left?.end === right?.end &&
    left?.term === right?.term
  );
}

// #region find-term
/** left、right 是光标两边的文字。返回正在输入的查询词 */
export function findTerm(left: string, right: string): string | null {
  void left;
  void right;
  // 第一步：@ 跟在汉字后面也算，邮箱和网址里的不算；/ 只在开头或空白后面算
  return null;
}
// #endregion find-term

// #region trigger
export function $getTrigger(): Trigger | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const node = selection.anchor.getNode();
  if (!$isTextNode(node) || node.isToken()) return null;

  const end = selection.anchor.offset;
  const text = node.getTextContent();
  const term = findTerm(text.slice(0, end), text.slice(end));
  if (term === null) return null;
  const start = end - term.length;
  // 查询词从节点开头算起时，左边的字在前一个节点里，例如一个引用标签
  const before = start === 0 ? node.getPreviousSibling()?.getTextContent() : undefined;
  if (before && findTerm(before + term, '') !== term) return null;
  return { key: node.getKey(), start, end, term };
}
// #endregion trigger
