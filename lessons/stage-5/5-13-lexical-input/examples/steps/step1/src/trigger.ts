import { $getSelection, $isRangeSelection, $isTextNode, type NodeKey } from 'lexical';
import { options, type Option } from './options.ts';

export type Trigger = {
  key: NodeKey;
  start: number;
  end: number;
  term: string;
  choices: Option[];
};

export function sameTrigger(left: Trigger | null, right: Trigger | null): boolean {
  return (
    left?.key === right?.key &&
    left?.start === right?.start &&
    left?.end === right?.end &&
    left?.term === right?.term
  );
}

// #region trigger
export function $getTrigger(): Trigger | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const node = selection.anchor.getNode();
  if (selection.anchor.type !== 'text' || !$isTextNode(node) || node.isToken()) return null;

  const end = selection.anchor.offset;
  const text = node.getTextContent();
  if (end < text.length && !/\s/u.test(text.charAt(end))) return null;
  const match = /(?:^|\s)([@/])([\p{L}\p{N}_-]*)$/u.exec(text.slice(0, end));
  if (!match) return null;
  const [, kind, search = ''] = match;
  const term = kind + search;
  const start = end - term.length;
  const left = node.getPreviousSibling()?.getTextContent();
  if (start === 0 && left && !/\s$/u.test(left)) return null;

  const query = search.toLowerCase();
  const choices = options.filter(
    (option) => option.kind === kind && option.label.toLowerCase().includes(query),
  );
  return choices.length ? { key: node.getKey(), start, end, term, choices } : null;
}
// #endregion trigger
