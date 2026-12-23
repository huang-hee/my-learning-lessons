import {
  $getNodeByKey,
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
  const titles: Record<Exclude<ReferenceState, 'ok'>, string> = {
    deleted: '文档已删除，请换一份',
    forbidden: '没有查看这份文档的权限',
  };

  function paint(key: string) {
    const element = editor.getElementByKey(key);
    const node = editor.read(() => $getNodeByKey(key));
    if (!element || !(node instanceof ReferenceNode)) return;
    const state = states.get(editor.read(() => $referenceId(node))) ?? 'ok';
    element.dataset['state'] = state;
    element.title = state === 'ok' ? '' : titles[state];
  }

  // 新建、重画的标签都经过这里，包括撤销、粘贴和恢复草稿带回来的
  const dispose = editor.registerMutationListener(ReferenceNode, (mutations) => {
    for (const [key, change] of mutations) if (change !== 'destroyed') paint(key);
  });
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
