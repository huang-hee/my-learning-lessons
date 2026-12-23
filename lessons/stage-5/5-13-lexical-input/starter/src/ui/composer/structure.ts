import {
  $create,
  $createLineBreakNode,
  $createTextNode,
  $getState,
  $isLineBreakNode,
  $isTextNode,
  $setState,
  createState,
  TextNode,
  type EditorConfig,
  type LexicalNode,
} from 'lexical';
import { safeHref } from '../../platform/markdown-check.ts';
import { $referenceId, ReferenceNode } from './reference.ts';
import type { Piece } from './types.ts';

// #region node
const kinds = ['link', 'mark', 'code'] as const;
const kindState = createState('kind', { parse: (value) => kinds.find((kind) => kind === value) });
const hrefState = createState('href', {
  parse: (value) => (typeof value === 'string' ? value : ''),
});

/** 链接、行首的记号、代码块。和引用一样是 token，不能从中间改。其余文字节点里写什么都只是字 */
export class StructureNode extends TextNode {
  override $config() {
    return this.config('structure', {
      extends: TextNode,
      stateConfigs: [kindState, hrefState],
    });
  }

  override createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.classList.add(`structure-${$getState(this, kindState)}`);
    element.title = $getState(this, hrefState);
    return element;
  }
}
// #endregion node

// #region pieces
/** 地址不合规的链接返回 null，只当文字 */
export const linkHref = ({ kind, text, href = '' }: Piece) =>
  kind === 'link' && text.trim() ? safeHref(href) : null;

export function $toPiece(node: LexicalNode): Piece | null {
  if ($isLineBreakNode(node)) return { text: '\n' };
  if (!$isTextNode(node)) return null;
  const text = node.getTextContent();
  if (node instanceof ReferenceNode) return { text, ref: $referenceId(node) };
  if (!(node instanceof StructureNode)) return { text };
  return { text, kind: $getState(node, kindState), href: $getState(node, hrefState) };
}

export function $fromPiece(piece: Piece): LexicalNode[] {
  if (piece.kind === 'mark' || piece.kind === 'code' || linkHref(piece)) {
    const node = $create(StructureNode).setTextContent(piece.text).setMode('token');
    $setState(node, kindState, piece.kind);
    return [$setState(node, hrefState, linkHref(piece) ?? '')];
  }
  return piece.text
    .split(/(\n)/)
    .filter(Boolean)
    .map((text) => (text === '\n' ? $createLineBreakNode() : $createTextNode(text)));
}
// #endregion pieces
