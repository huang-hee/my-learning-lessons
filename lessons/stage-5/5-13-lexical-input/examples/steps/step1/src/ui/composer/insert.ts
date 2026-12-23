import {
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $onUpdate,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
} from 'lexical';
import { $createReference } from './reference.ts';
import { $getTrigger, sameTrigger } from './trigger.ts';
import type { Choice, Trigger } from './types.ts';

// #region insert
/** 把查询词换成选中的内容。光标已经离开那个词时什么都不做 */
export function applyChoice(editor: LexicalEditor, expected: Trigger, { effect }: Choice) {
  const $replaceTerm = () => {
    const selection = $getSelection();
    if (!sameTrigger($getTrigger(), expected) || !$isRangeSelection(selection)) return;
    const node = selection.anchor.getNode();
    if (!$isTextNode(node)) return;
    node.select(expected.start, expected.end);
    if (effect.type === 'reference')
      selection.insertNodes([$createReference(effect.reference), $createTextNode(' ')]);
    else if (effect.type === 'text') selection.insertText(effect.text);
    else {
      selection.removeText();
      // 按键命令本身就在一次更新里，这里的 update 会排到它后面。动作要等查询词真的去掉之后再执行
      $onUpdate(effect.run);
    }
  };
  // 选中建议单独算一步，撤销一次回到查询词，不和前面打的字合并
  editor.update($replaceTerm, { tag: HISTORY_PUSH_TAG });
}
// #endregion insert
