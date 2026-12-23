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
/** 汉字之间不加空格，所以 @ 左边只排除英文单词的一部分：ops@team、a.b@c。＠ 是全角的 @ */
const mention = /(?<![\w.%+-])[@＠][\p{L}\p{N}_-]*$/u;
/**
 * 斜杠本身很常用：650 元/晚、和/或、https://。只在开头或空白后面算命令，命令名后可以跟一个参数。
 * 中文输入法按 / 键打出的是「、」，它不会出现在开头或空白后面，也算
 */
const command = /(?<!\S)[/、][\p{L}\p{N}_-]*(?: [\p{L}\p{N}_-]*)?$/u;

/** left、right 是光标两边的文字。返回正在输入的查询词 */
export function findTerm(left: string, right: string): string | null {
  // 右边紧跟着英文或数字，说明光标在一个词中间；跟着汉字不算
  if (/^[A-Za-z0-9_]/.test(right)) return null;
  const term = (mention.exec(left) ?? command.exec(left))?.[0];
  return term?.replace(/^＠/, '@').replace(/^、/, '/') ?? null;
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
