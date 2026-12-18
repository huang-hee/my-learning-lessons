import {
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
} from 'lexical';
import { $createReference } from './reference.ts';
import { $getTrigger, sameTrigger, type Trigger } from './trigger.ts';
import type { Option } from './options.ts';

// #region replace
export function insertChoice(editor: LexicalEditor, expected: Trigger, option: Option) {
  editor.update(() => {
    const trigger = $getTrigger();
    if (
      !trigger ||
      !sameTrigger(trigger, expected) ||
      !trigger.choices.some(({ id }) => id === option.id)
    )
      return;
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return;
    const node = selection.anchor.getNode();
    if (!$isTextNode(node)) return;

    node.select(trigger.start, trigger.end);
    if (option.kind === '/') {
      selection.insertText(option.text);
      return;
    }
    selection.insertNodes([$createReference(option), $createTextNode(' ')]);
  });
}
// #endregion replace
