import {
  $getPreviousSelection,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_HIGH,
  SELECTION_CHANGE_COMMAND,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical';

// #region caret
/** 光标原来在标签的哪一头。都不是时返回 null */
function $cameFrom(label: LexicalNode): 'start' | 'end' | null {
  const previous = $getPreviousSelection();
  if (!$isRangeSelection(previous)) return null;
  const { key, offset } = previous.anchor;
  const length = label.getTextContentSize();
  if (key === label.getKey()) return offset === 0 ? 'start' : offset === length ? 'end' : null;
  if (key === label.getNextSibling()?.getKey()) return 'end';
  return key === label.getPreviousSibling()?.getKey() ? 'start' : null;
}

/** 光标不停在引用、链接这些标签中间：在那里打一个字，Lexical 会把整个标签换成这个字 */
export function keepCaretOutside(editor: LexicalEditor): () => void {
  return editor.registerCommand(
    SELECTION_CHANGE_COMMAND,
    () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
      const { offset } = selection.anchor;
      const node = selection.anchor.getNode();
      const length = node.getTextContentSize();
      if (!$isTextNode(node) || !node.isToken() || offset === 0 || offset === length) return false;
      // 从一头走进来就从另一头出去，方向键不会卡住；鼠标点在中间时去近的一头
      const from = $cameFrom(node) ?? (offset * 2 < length ? 'end' : 'start');
      const to = from === 'end' ? 0 : length;
      node.select(to, to);
      return false;
    },
    COMMAND_PRIORITY_HIGH,
  );
}
// #endregion caret
