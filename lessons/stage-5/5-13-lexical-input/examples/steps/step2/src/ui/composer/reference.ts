import {
  $create,
  $getState,
  $nodesOfType,
  $setState,
  createState,
  TextNode,
  type EditorConfig,
} from 'lexical';
import type { Reference } from './types.ts';

// #region node
const idState = createState('refId', {
  parse: (value) => (typeof value === 'string' ? value : ''),
});

export class ReferenceNode extends TextNode {
  override $config() {
    return this.config('reference', { extends: TextNode, stateConfigs: [idState] });
  }

  override createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.classList.add('reference');
    return element;
  }
}

/** token 模式的文字不能从中间改，删除时整个删掉 */
export function $createReference({ id, label }: Reference): TextNode {
  const node = $create(ReferenceNode).setTextContent(`@${label}`).setMode('token');
  return $setState(node, idState, id);
}

export const $referenceId = (node: ReferenceNode) => $getState(node, idState);
// #endregion node

// #region read
/** 引用了哪些文档。同一份文档引用几次都只算一次 */
export const $referencedIds = (): string[] => [
  ...new Set($nodesOfType(ReferenceNode).map($referenceId)),
];
// #endregion read
