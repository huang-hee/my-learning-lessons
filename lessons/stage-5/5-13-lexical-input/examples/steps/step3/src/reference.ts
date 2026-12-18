import {
  $create,
  $getRoot,
  $getState,
  $nodesOfType,
  $setState,
  createState,
  TextNode,
  type EditorConfig,
} from 'lexical';
import { options, type Option, type RequestPreview } from './options.ts';

// #region reference-node
const refId = createState('refId', {
  parse: (value) => (typeof value === 'string' ? value : ''),
});

export class ReferenceNode extends TextNode {
  override $config() {
    return this.config('policy-reference', { extends: TextNode, stateConfigs: [refId] });
  }

  override createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.classList.add('reference-chip');
    return element;
  }
}

export function $createReference(option: Extract<Option, { kind: '@' }>): TextNode {
  return $setState(
    $create(ReferenceNode).setTextContent(`@${option.label}`).setMode('token'),
    refId,
    option.id,
  );
}
export const referenceNodes = [ReferenceNode];
// #endregion reference-node

// #region request
export function $readRequest(): RequestPreview {
  const ids = new Set($nodesOfType(ReferenceNode).map((node) => $getState(node, refId)));
  return {
    text: $getRoot().getTextContent().trim(),
    documents: options.flatMap((option) =>
      option.kind === '@' && ids.has(option.id) ? [option.document] : [],
    ),
  };
}
// #endregion request
