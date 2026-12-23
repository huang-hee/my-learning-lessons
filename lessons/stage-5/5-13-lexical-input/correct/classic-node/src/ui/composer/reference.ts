import {
  $applyNodeReplacement,
  $nodesOfType,
  TextNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedTextNode,
  type Spread,
} from 'lexical';
import type { Reference } from './types.ts';

type SerializedReference = Spread<{ refId: string }, SerializedTextNode>;

export class ReferenceNode extends TextNode {
  __refId: string;

  constructor(text = '', refId = '', key?: NodeKey) {
    super(text, key);
    this.__refId = refId;
  }

  static override getType() {
    return 'reference';
  }

  static override clone(node: ReferenceNode) {
    return new ReferenceNode(node.__text, node.__refId, node.__key);
  }

  static override importJSON(json: SerializedReference) {
    return $applyNodeReplacement(new ReferenceNode('', json.refId)).updateFromJSON(json);
  }

  override exportJSON(): SerializedReference {
    return { ...super.exportJSON(), refId: this.__refId };
  }

  override afterCloneFrom(previous: LexicalNode) {
    super.afterCloneFrom(previous as this);
    this.__refId = (previous as ReferenceNode).__refId;
  }

  override createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.classList.add('reference');
    return element;
  }
}

export function $createReference({ id, label }: Reference): TextNode {
  return $applyNodeReplacement(new ReferenceNode(`@${label}`, id)).setMode('token');
}

export const $referenceId = (node: ReferenceNode) => node.getLatest().__refId;

export function $referencedIds(): string[] {
  const ids: string[] = [];
  for (const node of $nodesOfType(ReferenceNode)) {
    const id = $referenceId(node);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}
