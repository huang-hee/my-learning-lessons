import {
  $nodesOfType,
  HISTORY_MERGE_TAG,
  SKIP_SELECTION_FOCUS_TAG,
  type LexicalEditor,
} from 'lexical';
import { $referenceId, ReferenceNode } from './reference.ts';
import type { ReferenceState } from './types.ts';

/** 引用的状态是查出来的，不是用户写的，所以只画在 DOM 上，不进编辑器内容，也不进撤销历史 */
export function trackReferenceStates(editor: LexicalEditor) {
  let states: ReadonlyMap<string, ReferenceState> = new Map();

  // #region paint
  function paint(key: string) {
    // 第二步：把 states 里的状态写到这个标签的 DOM 上
    void key;
    void states;
  }

  const dispose = () => {};
  // #endregion paint

  return {
    dispose,
    show(next: ReadonlyMap<string, ReferenceState>) {
      states = next;
      const keys = editor.read(() => $nodesOfType(ReferenceNode).map((node) => node.getKey()));
      keys.forEach(paint);
    },
  };
}

/** 文档改了名字：标签跟着换，不单独占一步撤销 */
export function renameReferences(editor: LexicalEditor, labels: ReadonlyMap<string, string>) {
  editor.update(
    () => {
      for (const node of $nodesOfType(ReferenceNode)) {
        const label = labels.get($referenceId(node));
        if (label && node.getTextContent() !== `@${label}`) node.setTextContent(`@${label}`);
      }
    },
    { tag: [HISTORY_MERGE_TAG, SKIP_SELECTION_FOCUS_TAG], discrete: true },
  );
}
